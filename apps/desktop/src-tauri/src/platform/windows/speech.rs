use super::*;

struct WinTempFileGuard(PathBuf);

impl Drop for WinTempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

static WIN_STT_COUNTER: AtomicU64 = AtomicU64::new(1);

impl SpeechRecognizerProvider for WindowsPlatform {
    fn transcribe_wav_native(
        &self,
        wav_bytes: &[u8],
        language: &str,
    ) -> PlatformResult<SpeechTranscriptionResult> {
        if wav_bytes.len() < 44 || &wav_bytes[0..4] != b"RIFF" || &wav_bytes[8..12] != b"WAVE" {
            return Err(PlatformError::Internal(
                "invalid WAV audio payload for Windows speech recognition".into(),
            ));
        }

        let started = Instant::now();
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let seq = WIN_STT_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let pid = std::process::id();
        let wav_path = std::env::temp_dir().join(format!("heymoss-stt-{pid}-{stamp}-{seq}.wav"));
        fs::write(&wav_path, wav_bytes)
            .map_err(|e| PlatformError::Internal(format!("failed staging WAV for STT: {e}")))?;
        let _cleanup = WinTempFileGuard(wav_path.clone());

        // Use Windows built-in System.Speech offline engine; pass file path and locale
        // exclusively via environment variables and -EncodedCommand to avoid shell quoting issues.
        let script = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$wav = $env:HEYMOSS_WAV_PATH
$want = $env:HEYMOSS_STT_LOCALE
$installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
if (-not $installed -or $installed.Count -eq 0) {
  throw 'NO_WINDOWS_SPEECH_PACK'
}
$picked = $installed | Where-Object { $_.Culture.Name -ieq $want } | Select-Object -First 1
if (-not $picked -and $want) {
  $prefix = ($want -split '-')[0]
  $picked = $installed | Where-Object { $_.Culture.TwoLetterISOLanguageName -ieq $prefix } | Select-Object -First 1
}
if (-not $picked) { $picked = $installed[0] }
$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($picked.Id)
$engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$engine.SetInputToWaveFile($wav)
$parts = New-Object System.Collections.Generic.List[string]
while ($true) {
  $res = $engine.Recognize()
  if ($null -eq $res) { break }
  if ($res.Text) { $parts.Add($res.Text) }
}
$engine.Dispose()
[Console]::Out.Write(($parts -join ' ').Trim())
"#;
        let encoded = encode_powershell_utf16le_base64(script);

        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-InputFormat",
                "None",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .env("HEYMOSS_WAV_PATH", &wav_path)
            .env("HEYMOSS_STT_LOCALE", language)
            .output()
            .map_err(|e| {
                PlatformError::Internal(format!("Windows System.Speech invocation failed: {e}"))
            })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            if stderr.contains("NO_WINDOWS_SPEECH_PACK") {
                return Err(PlatformError::PermissionDenied(
                    "Windows 尚未安装离线语音识别包，请前往「设置 → 时间和语言 → 语音」添加中文/英文语音包，或在 HeyMoss 设置切换至云端 STT。".into(),
                ));
            }
            return Err(PlatformError::Internal(format!(
                "Windows native speech recognition error: {}",
                stderr.trim().chars().take(240).collect::<String>()
            )));
        }

        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Ok(SpeechTranscriptionResult {
            text,
            latency_ms: started.elapsed().as_millis() as u64,
            engine: "windows_system_speech".into(),
        })
    }

    fn start_live_speech_stream(
        &self,
        language: &str,
        on_partial: Box<dyn Fn(String, bool) + Send + Sync>,
    ) -> PlatformResult<Option<Box<dyn LiveSpeechStream>>> {
        WindowsLiveSpeechStream::start(language, on_partial)
    }
}

struct WindowsLiveSpeechStream {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    pcm_scratch: Vec<u8>,
    broken_pipe: bool,
    cancelled: Arc<AtomicBool>,
    acc: Arc<Mutex<WinSpeechTranscriptAccumulator>>,
    reader_handle: Option<thread::JoinHandle<()>>,
}

impl WindowsLiveSpeechStream {
    fn start(
        language: &str,
        on_partial: Box<dyn Fn(String, bool) + Send + Sync>,
    ) -> PlatformResult<Option<Box<dyn LiveSpeechStream>>> {
        // Inline C# runner compiled in-memory by .NET using Windows built-in System.Speech
        // (zero Python, zero external DLLs). Delivered via UTF-16LE Base64 -EncodedCommand
        // with -InputFormat None so raw 16kHz mono PCM16 bytes flow cleanly over stdin and
        // quotes/newlines in C# source are never mangled by Windows command-line parsing.
        let script = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$code = @'
using System;
using System.IO;
using System.Threading;
using System.Speech.AudioFormat;
using System.Speech.Recognition;

public sealed class HeyMossStdinPcmStream : Stream {
    private readonly Stream _inner;
    public HeyMossStdinPcmStream(Stream inner) { _inner = inner; }
    public override bool CanRead { get { return true; } }
    public override bool CanSeek { get { return false; } }
    public override bool CanWrite { get { return false; } }
    public override long Length { get { throw new NotSupportedException(); } }
    public override long Position {
        get { throw new NotSupportedException(); }
        set { throw new NotSupportedException(); }
    }
    public override void Flush() {}
    public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
    public override void SetLength(long value) { throw new NotSupportedException(); }
    public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    public override int Read(byte[] buffer, int offset, int count) {
        if (count <= 0) return 0;
        int n = _inner.Read(buffer, offset, count);
        return n < 0 ? 0 : n;
    }
}

public static class HeyMossLiveSpeechRunner {
    private static readonly object OutLock = new object();

    private static void EmitLine(string line) {
        lock (OutLock) {
            Console.Out.WriteLine(line);
            Console.Out.Flush();
        }
    }

    public static int Run(string wantLocale) {
        var installed = SpeechRecognitionEngine.InstalledRecognizers();
        if (installed == null || installed.Count == 0) {
            EmitLine("ERR:NO_WINDOWS_SPEECH_PACK");
            return 2;
        }
        RecognizerInfo picked = null;
        if (!string.IsNullOrWhiteSpace(wantLocale)) {
            foreach (var info in installed) {
                if (string.Equals(info.Culture.Name, wantLocale, StringComparison.OrdinalIgnoreCase)) {
                    picked = info;
                    break;
                }
            }
            if (picked == null) {
                var prefix = wantLocale.Split('-')[0];
                foreach (var info in installed) {
                    if (string.Equals(info.Culture.TwoLetterISOLanguageName, prefix, StringComparison.OrdinalIgnoreCase)) {
                        picked = info;
                        break;
                    }
                }
            }
        }
        if (picked == null) picked = installed[0];

        using (var engine = new SpeechRecognitionEngine(picked.Id))
        using (var done = new ManualResetEventSlim(false)) {
            engine.LoadGrammar(new DictationGrammar());
            engine.SpeechHypothesized += (s, e) => {
                var txt = (e.Result != null ? e.Result.Text : null);
                if (!string.IsNullOrWhiteSpace(txt)) {
                    EmitLine("PARTIAL:" + txt.Replace("\r", " ").Replace("\n", " ").Trim());
                }
            };
            engine.SpeechRecognized += (s, e) => {
                var txt = (e.Result != null ? e.Result.Text : null);
                if (!string.IsNullOrWhiteSpace(txt)) {
                    EmitLine("FINAL:" + txt.Replace("\r", " ").Replace("\n", " ").Trim());
                }
            };
            engine.RecognizeCompleted += (s, e) => {
                done.Set();
            };

            // Signal READY before attaching the blocking stdin PCM stream so the Rust caller
            // immediately begins streaming microphone samples with zero startup deadlock risk.
            EmitLine("READY");

            var fmt = new SpeechAudioFormatInfo(16000, AudioBitsPerSample.Sixteen, AudioChannel.Mono);
            using (var rawStdin = Console.OpenStandardInput())
            using (var pcmStream = new HeyMossStdinPcmStream(rawStdin)) {
                engine.SetInputToAudioStream(pcmStream, fmt);
                engine.RecognizeAsync(RecognizeMode.Multiple);
                done.Wait();
            }
        }
        return 0;
    }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies @('System.Speech')
[HeyMossLiveSpeechRunner]::Run($env:HEYMOSS_STT_LOCALE) | Out-Null
"#;
        let encoded = encode_powershell_utf16le_base64(script);

        let mut child = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-InputFormat",
                "None",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .env("HEYMOSS_STT_LOCALE", language)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| {
                PlatformError::Internal(format!("Windows live speech spawn failed: {e}"))
            })?;

        let stdin = child.stdin.take();
        let Some(stdout) = child.stdout.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Ok(None);
        };

        let cancelled = Arc::new(AtomicBool::new(false));
        let acc = Arc::new(Mutex::new(WinSpeechTranscriptAccumulator::default()));
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();

        let cancelled_bg = cancelled.clone();
        let acc_bg = acc.clone();
        let reader_handle = thread::spawn(move || {
            let mut ready_tx = Some(ready_tx);
            let reader = BufReader::new(stdout);
            for line_res in reader.lines() {
                let Ok(line) = line_res else { break };
                if cancelled_bg.load(AtomicOrdering::Relaxed) {
                    break;
                }
                match parse_live_speech_line(&line) {
                    Some(WinSpeechStreamEvent::Ready) => {
                        if let Some(tx) = ready_tx.take() {
                            let _ = tx.send(Ok(()));
                        }
                    }
                    Some(WinSpeechStreamEvent::Error(err)) => {
                        if let Some(tx) = ready_tx.take() {
                            let _ = tx.send(Err(err));
                        }
                        break;
                    }
                    Some(WinSpeechStreamEvent::Partial(text)) => {
                        if let Some(tx) = ready_tx.take() {
                            let _ = tx.send(Ok(()));
                        }
                        let full = acc_bg
                            .lock()
                            .map(|mut g| g.push_partial(&text))
                            .unwrap_or(text);
                        if !full.is_empty() {
                            on_partial(full, false);
                        }
                    }
                    Some(WinSpeechStreamEvent::Final(text)) => {
                        if let Some(tx) = ready_tx.take() {
                            let _ = tx.send(Ok(()));
                        }
                        let full = acc_bg
                            .lock()
                            .map(|mut g| g.push_final(&text))
                            .unwrap_or(text);
                        if !full.is_empty() {
                            on_partial(full, true);
                        }
                    }
                    None => {}
                }
            }
            if let Some(tx) = ready_tx.take() {
                let _ = tx.send(Err("windows_live_speech_closed_before_ready".into()));
            }
        });

        // Allow up to 5s for cold .NET Add-Type compilation; gracefully degrade on missing pack/timeout.
        match ready_rx.recv_timeout(Duration::from_millis(5000)) {
            Ok(Ok(())) => Ok(Some(Box::new(Self {
                child: Some(child),
                stdin,
                pcm_scratch: Vec::with_capacity(4096),
                broken_pipe: false,
                cancelled,
                acc,
                reader_handle: Some(reader_handle),
            }))),
            Ok(Err(_)) | Err(_) => {
                cancelled.store(true, AtomicOrdering::Relaxed);
                drop(stdin);
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader_handle.join();
                Ok(None)
            }
        }
    }
}

impl LiveSpeechStream for WindowsLiveSpeechStream {
    fn push_pcm_16k(&mut self, samples: &[f32]) {
        if self.broken_pipe || samples.is_empty() {
            return;
        }
        let Some(stdin) = self.stdin.as_mut() else {
            return;
        };
        f32_pcm_to_i16_le_bytes(samples, &mut self.pcm_scratch);
        if stdin.write_all(&self.pcm_scratch).is_err() || stdin.flush().is_err() {
            self.broken_pipe = true;
        }
    }

    fn finish(mut self: Box<Self>) -> PlatformResult<Option<String>> {
        // Closing stdin signals EOF to HeyMossStdinPcmStream so SpeechRecognitionEngine
        // commits the final utterance and emits RecognizeCompleted cleanly.
        drop(self.stdin.take());
        if let Some(mut child) = self.child.take() {
            let deadline = Instant::now() + Duration::from_millis(2400);
            loop {
                match child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) if Instant::now() < deadline => {
                        thread::sleep(Duration::from_millis(25));
                    }
                    _ => {
                        let _ = child.kill();
                        let _ = child.wait();
                        break;
                    }
                }
            }
        }
        if let Some(handle) = self.reader_handle.take() {
            let _ = handle.join();
        }
        let text = self
            .acc
            .lock()
            .map(|g| g.combined())
            .unwrap_or_default();
        Ok(if text.is_empty() { None } else { Some(text) })
    }

    fn cancel(mut self: Box<Self>) {
        self.cancelled.store(true, AtomicOrdering::Relaxed);
        drop(self.stdin.take());
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(handle) = self.reader_handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for WindowsLiveSpeechStream {
    fn drop(&mut self) {
        self.cancelled.store(true, AtomicOrdering::Relaxed);
        drop(self.stdin.take());
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
