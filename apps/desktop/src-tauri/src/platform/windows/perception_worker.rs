use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::helpers::encode_powershell_utf16le_base64;
use super::CREATE_NO_WINDOW;
use crate::platform::traits::{PlatformError, PlatformResult};

const WORKER_READY_MARKER: &str = "HEYMOSS_WORKER_READY";
const WORKER_STARTUP_TIMEOUT: Duration = Duration::from_secs(15);
const WORKER_REQUEST_TIMEOUT: Duration = Duration::from_secs(12);

const WORKER_BOOTSTRAP_CMD: &str = "Invoke-Expression $env:HEYMOSS_WORKER_SCRIPT";

pub(super) const WIN_PERCEPTION_WORKER_SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Web.Extensions
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$workerCs = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

public static class HMWinPerceptionWorker {
    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    private static readonly ImageCodecInfo JpegCodec = FindJpegCodec();

    private static ImageCodecInfo FindJpegCodec() {
        foreach (var codec in ImageCodecInfo.GetImageEncoders()) {
            if (string.Equals(codec.MimeType, "image/jpeg", StringComparison.OrdinalIgnoreCase)) {
                return codec;
            }
        }
        return null;
    }

    public static void EnableDpiAwareness() {
        try {
            if (SetProcessDpiAwarenessContext((IntPtr)(-4))) return;
        } catch {}
        try {
            SetProcessDPIAware();
        } catch {}
    }

    private static JavaScriptSerializer NewSerializer() {
        return new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
    }

    public static string SerializeError(string message) {
        var ser = NewSerializer();
        return ser.Serialize(new Dictionary<string, object> {
            { "ok", false },
            { "error", message ?? "unknown worker error" }
        });
    }

    public static string SerializeOcrBlocks(string[] texts, double[] nxs, double[] nys) {
        var ser = NewSerializer();
        int n = Math.Min(texts != null ? texts.Length : 0, Math.Min(nxs != null ? nxs.Length : 0, nys != null ? nys.Length : 0));
        var blocks = new List<Dictionary<string, object>>(n);
        for (int i = 0; i < n; i++) {
            var t = texts[i];
            if (string.IsNullOrWhiteSpace(t)) continue;
            blocks.Add(new Dictionary<string, object> {
                { "text", t },
                { "confidence", 0.9 },
                { "nx", Math.Round(nxs[i], 4) },
                { "ny", Math.Round(nys[i], 4) }
            });
        }
        return ser.Serialize(new Dictionary<string, object> {
            { "ok", true },
            { "blocks", blocks }
        });
    }

    public static string CaptureJpegJson(int ox, int oy, int sw, int sh, int dw, int dh) {
        sw = Math.Max(1, sw);
        sh = Math.Max(1, sh);
        dw = Math.Max(1, dw);
        dh = Math.Max(1, dh);
        Bitmap src = null;
        Bitmap target = null;
        try {
            src = new Bitmap(sw, sh);
            using (var g = Graphics.FromImage(src)) {
                g.CopyFromScreen(new System.Drawing.Point(ox, oy), System.Drawing.Point.Empty, new System.Drawing.Size(sw, sh));
            }
            if (dw != sw || dh != sh) {
                target = new Bitmap(dw, dh);
                using (var rg = Graphics.FromImage(target)) {
                    rg.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    rg.DrawImage(src, 0, 0, dw, dh);
                }
                src.Dispose();
                src = null;
            } else {
                target = src;
                src = null;
            }

            using (var ms = new MemoryStream()) {
                if (JpegCodec != null) {
                    using (var enc = new EncoderParameters(1)) {
                        enc.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 78L);
                        target.Save(ms, JpegCodec, enc);
                    }
                } else {
                    target.Save(ms, ImageFormat.Jpeg);
                }
                var b64 = Convert.ToBase64String(ms.ToArray());
                var ser = NewSerializer();
                return ser.Serialize(new Dictionary<string, object> {
                    { "ok", true },
                    { "base64", b64 },
                    { "width", dw },
                    { "height", dh }
                });
            }
        } finally {
            if (target != null) target.Dispose();
            if (src != null) src.Dispose();
        }
    }

    public static string CaptureBackdropPngJson(int ox, int oy, int sw, int sh, int dw, int dh) {
        sw = Math.Max(1, sw);
        sh = Math.Max(1, sh);
        dw = Math.Max(1, dw);
        dh = Math.Max(1, dh);
        using (var src = new Bitmap(sw, sh)) {
            using (var g = Graphics.FromImage(src)) {
                g.CopyFromScreen(new System.Drawing.Point(ox, oy), System.Drawing.Point.Empty, new System.Drawing.Size(sw, sh));
            }
            using (var tiny = new Bitmap(dw, dh)) {
                using (var tg = Graphics.FromImage(tiny)) {
                    tg.DrawImage(src, 0, 0, dw, dh);
                }
                using (var ms = new MemoryStream()) {
                    tiny.Save(ms, ImageFormat.Png);
                    var b64 = Convert.ToBase64String(ms.ToArray());
                    var ser = NewSerializer();
                    return ser.Serialize(new Dictionary<string, object> {
                        { "ok", true },
                        { "base64", b64 }
                    });
                }
            }
        }
    }

    public static byte[] CaptureScreenBmpBytes(int ox, int oy, int sw, int sh, int dw, int dh) {
        sw = Math.Max(1, sw);
        sh = Math.Max(1, sh);
        dw = Math.Max(1, dw);
        dh = Math.Max(1, dh);
        Bitmap src = null;
        Bitmap target = null;
        try {
            src = new Bitmap(sw, sh, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(src)) {
                g.CopyFromScreen(new System.Drawing.Point(ox, oy), System.Drawing.Point.Empty, new System.Drawing.Size(sw, sh));
            }
            if (dw != sw || dh != sh) {
                target = new Bitmap(dw, dh, PixelFormat.Format24bppRgb);
                using (var rg = Graphics.FromImage(target)) {
                    rg.InterpolationMode = InterpolationMode.Bilinear;
                    rg.DrawImage(src, 0, 0, dw, dh);
                }
                src.Dispose();
                src = null;
            } else {
                target = src;
                src = null;
            }
            using (var ms = new MemoryStream()) {
                target.Save(ms, ImageFormat.Bmp);
                return ms.ToArray();
            }
        } finally {
            if (target != null) target.Dispose();
            if (src != null) src.Dispose();
        }
    }

    private static string RoleName(ControlType c) {
        if (c == null) return "";
        if (c == ControlType.Button) return "Button";
        if (c == ControlType.Hyperlink) return "Link";
        if (c == ControlType.Edit) return "Edit";
        if (c == ControlType.CheckBox) return "CheckBox";
        if (c == ControlType.RadioButton) return "RadioButton";
        if (c == ControlType.ComboBox) return "ComboBox";
        if (c == ControlType.MenuItem) return "MenuItem";
        if (c == ControlType.TabItem) return "Tab";
        if (c == ControlType.ListItem) return "ListItem";
        if (c == ControlType.TreeItem) return "TreeItem";
        if (c == ControlType.Slider) return "Slider";
        if (c == ControlType.SplitButton) return "SplitButton";
        if (c == ControlType.DataItem) return "Cell";
        if (c == ControlType.HeaderItem) return "Header";
        if (c == ControlType.Text) return "Text";
        if (c == ControlType.Document) return "Document";
        return "";
    }

    private static bool IsLeaf(ControlType c) {
        return c == ControlType.Text
            || c == ControlType.Image
            || c == ControlType.Separator
            || c == ControlType.ScrollBar
            || c == ControlType.Thumb;
    }

    private static string CleanLabel(string s, int max) {
        if (string.IsNullOrWhiteSpace(s)) return "";
        var sb = new StringBuilder(Math.Min(s.Length, max + 4));
        bool sp = false;
        for (int i = 0; i < s.Length && sb.Length < max; i++) {
            char c = s[i];
            if (c == '\uFFFC' || c == '\u200B' || c == '\uFEFF') continue;
            if (char.IsWhiteSpace(c)) {
                if (!sp && sb.Length > 0) {
                    sb.Append(' ');
                    sp = true;
                }
            } else if (!char.IsControl(c)) {
                sb.Append(c);
                sp = false;
            }
        }
        return sb.ToString().Trim();
    }

    public static string InspectUiaJson(long hw, int ox, int oy, int dw, int dh, int maxDepth) {
        var ser = NewSerializer();
        var lk = new object();
        var nodes = new List<Dictionary<string, object>>();
        var ex = new StringBuilder();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        if (hw == 0 || dw <= 0 || dh <= 0) {
            return ser.Serialize(new Dictionary<string, object> {
                { "ok", true },
                { "nodes", nodes },
                { "webTextExcerpt", "" }
            });
        }

        var t = new Thread(() => {
            try {
                var root = AutomationElement.FromHandle(new IntPtr(hw));
                if (root == null) return;
                var sw = Stopwatch.StartNew();
                var walker = TreeWalker.ControlViewWalker;

                Action<AutomationElement, int, bool> record = (el, cap, addExcerpt) => {
                    var inf = el.Current;
                    var ct = inf.ControlType;
                    var role = RoleName(ct);
                    if (role == "" || role == "Document") return;
                    string label = CleanLabel(inf.Name, 120);
                    if (label == "" && (ct == ControlType.Edit || ct == ControlType.ComboBox)) {
                        if (inf.IsPassword) {
                            label = "[PasswordField]";
                        } else {
                            try {
                                object vp;
                                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vp)) {
                                    var v = vp as ValuePattern;
                                    if (v != null) label = CleanLabel(v.Current.Value, 120);
                                }
                            } catch {}
                        }
                    }
                    if (label == "") label = CleanLabel(inf.HelpText, 120);
                    if (label == "") return;

                    var rc = inf.BoundingRectangle;
                    lock (lk) {
                        if (addExcerpt && (role == "Text" || role == "Link" || role == "Header") && ex.Length < 4200 && seen.Add(label)) {
                            if (ex.Length > 0) ex.Append('\n');
                            ex.Append(label);
                        }
                        if (nodes.Count < cap && !rc.IsEmpty && !double.IsInfinity(rc.Width) && !double.IsInfinity(rc.Height) && rc.Width >= 2 && rc.Height >= 2) {
                            double nx = (rc.Left + rc.Width * 0.5 - ox) / (double)dw;
                            double ny = (rc.Top + rc.Height * 0.5 - oy) / (double)dh;
                            if (nx >= -0.02 && nx <= 1.02 && ny >= -0.02 && ny <= 1.02) {
                                nodes.Add(new Dictionary<string, object> {
                                    { "role", role },
                                    { "label", label },
                                    { "nx", Math.Round(Math.Max(0, Math.Min(1, nx)), 4) },
                                    { "ny", Math.Round(Math.Max(0, Math.Min(1, ny)), 4) }
                                });
                            }
                        }
                    }
                };

                var queue = new Queue<Tuple<AutomationElement, int>>();
                var docs = new List<AutomationElement>();
                queue.Enqueue(Tuple.Create(root, 0));
                int visited = 0;

                while (queue.Count > 0 && visited < 360 && sw.ElapsedMilliseconds < 450) {
                    int nodeCount;
                    lock (lk) { nodeCount = nodes.Count; }
                    if (nodeCount >= 120) break;
                    var cur = queue.Dequeue();
                    var el = cur.Item1;
                    int depth = cur.Item2;
                    visited++;
                    try {
                        var inf = el.Current;
                        if (inf.IsOffscreen) continue;
                        var ct = inf.ControlType;
                        if (ct == ControlType.Document) {
                            if (docs.Count < 2) docs.Add(el);
                            continue;
                        }
                        record(el, docs.Count > 0 ? 55 : 120, false);
                        if (depth < maxDepth && !IsLeaf(ct) && visited < 360) {
                            var ch = walker.GetFirstChild(el);
                            int sc = 0;
                            while (ch != null && sc < 48 && sw.ElapsedMilliseconds < 450) {
                                queue.Enqueue(Tuple.Create(ch, depth + 1));
                                ch = walker.GetNextSibling(ch);
                                sc++;
                            }
                        }
                    } catch {}
                }

                int docVisited = 0;
                foreach (var docRoot in docs) {
                    if (sw.ElapsedMilliseconds >= 1200) break;
                    var stack = new Stack<Tuple<AutomationElement, int>>();
                    try {
                        var docName = CleanLabel(docRoot.Current.Name, 160);
                        if (docName != "") {
                            lock (lk) {
                                if (seen.Add(docName)) {
                                    if (ex.Length > 0) ex.Append('\n');
                                    ex.Append(docName);
                                }
                            }
                        }
                        var kids = new List<AutomationElement>();
                        var c = walker.GetFirstChild(docRoot);
                        while (c != null && kids.Count < 48 && sw.ElapsedMilliseconds < 1200) {
                            kids.Add(c);
                            c = walker.GetNextSibling(c);
                        }
                        for (int i = kids.Count - 1; i >= 0; i--) {
                            stack.Push(Tuple.Create(kids[i], 1));
                        }
                    } catch {
                        continue;
                    }

                    while (stack.Count > 0 && docVisited < 420 && sw.ElapsedMilliseconds < 1200) {
                        int nodeCount;
                        int exLen;
                        lock (lk) {
                            nodeCount = nodes.Count;
                            exLen = ex.Length;
                        }
                        if (nodeCount >= 120 && exLen >= 4200) break;
                        var cur = stack.Pop();
                        var el = cur.Item1;
                        int depth = cur.Item2;
                        docVisited++;
                        try {
                            var inf = el.Current;
                            if (inf.IsOffscreen) continue;
                            var ct = inf.ControlType;
                            record(el, 120, true);
                            if (depth < maxDepth + 4 && !IsLeaf(ct) && docVisited < 420) {
                                var kids = new List<AutomationElement>();
                                var c = walker.GetFirstChild(el);
                                while (c != null && kids.Count < 32 && sw.ElapsedMilliseconds < 1200) {
                                    kids.Add(c);
                                    c = walker.GetNextSibling(c);
                                }
                                for (int i = kids.Count - 1; i >= 0; i--) {
                                    stack.Push(Tuple.Create(kids[i], depth + 1));
                                }
                            }
                        } catch {}
                    }
                }
            } catch {}
        });

        t.IsBackground = true;
        t.Start();
        t.Join(1500);

        lock (lk) {
            return ser.Serialize(new Dictionary<string, object> {
                { "ok", true },
                { "nodes", new List<Dictionary<string, object>>(nodes) },
                { "webTextExcerpt", ex.ToString() }
            });
        }
    }
}
'@

Add-Type -TypeDefinition $workerCs -ReferencedAssemblies @(
    'System.Drawing',
    'UIAutomationClient',
    'UIAutomationTypes',
    'WindowsBase',
    'System.Web.Extensions'
)

[HMWinPerceptionWorker]::EnableDpiAwareness()

$script:asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
$script:ocrEngine = $null
$script:jsSer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$script:jsSer.MaxJsonLength = 32 * 1024 * 1024

function Await-WinRtOp($op, $resType) {
    $t = $script:asTaskGeneric.MakeGenericMethod($resType).Invoke($null, @($op))
    $t.Wait(-1) | Out-Null
    return $t.Result
}

function Invoke-HMWinOcr([int]$ox, [int]$oy, [int]$ow, [int]$oh) {
    $ow = [Math]::Max(1, $ow)
    $oh = [Math]::Max(1, $oh)
    if ($null -eq $script:ocrEngine) {
        $script:ocrEngine = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]::TryCreateFromUserProfileLanguages()
    }
    if ($null -eq $script:ocrEngine) {
        throw 'NO_WINDOWS_OCR_LANGUAGE_PACK'
    }

    $maxDim = 1920
    $dw = $ow
    $dh = $oh
    if ($ow -gt $maxDim -or $oh -gt $maxDim) {
        $scale = [double]$maxDim / [double]([Math]::Max($ow, $oh))
        $dw = [Math]::Max(1, [int][Math]::Round($ow * $scale))
        $dh = [Math]::Max(1, [int][Math]::Round($oh * $scale))
    }

    $bmpBytes = [HMWinPerceptionWorker]::CaptureScreenBmpBytes($ox, $oy, $ow, $oh, $dw, $dh)
    $ms = [System.IO.MemoryStream]::new($bmpBytes)
    $ms.Position = 0
    $ras = $null
    $sbmp = $null
    try {
        $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
        $dec = Await-WinRtOp ([Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $sbmp = Await-WinRtOp ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $res = Await-WinRtOp ($script:ocrEngine.RecognizeAsync($sbmp)) ([Windows.Media.Ocr.OcrResult])
        $texts = New-Object 'System.Collections.Generic.List[string]'
        $nxs = New-Object 'System.Collections.Generic.List[double]'
        $nys = New-Object 'System.Collections.Generic.List[double]'
        foreach ($line in $res.Lines) {
            if ($texts.Count -ge 140) { break }
            $words = @($line.Words)
            if ($words.Length -gt 0) {
                $w0 = $words[0]
                $w1 = $words[$words.Length - 1]
                $cx = (([double]$w0.BoundingRect.X + [double]$w1.BoundingRect.X + [double]$w1.BoundingRect.Width) / 2.0) / [double]$dw
                $cy = ([double]$w0.BoundingRect.Y + [double]$w0.BoundingRect.Height / 2.0) / [double]$dh
                $texts.Add([string]$line.Text)
                $nxs.Add([double]$cx)
                $nys.Add([double]$cy)
            }
        }
        return [HMWinPerceptionWorker]::SerializeOcrBlocks($texts.ToArray(), $nxs.ToArray(), $nys.ToArray())
    } finally {
        if ($sbmp) { try { $sbmp.Dispose() } catch {} }
        if ($ras) { try { $ras.Dispose() } catch {} }
        if ($ms) { try { $ms.Dispose() } catch {} }
    }
}

[Console]::Out.WriteLine('HEYMOSS_WORKER_READY')
[Console]::Out.Flush()

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $trimmed = $line.Trim()
    if ($trimmed.Length -eq 0) { continue }
    try {
        $req = $script:jsSer.DeserializeObject($trimmed)
        $op = [string]$req['op']
        if ($op -eq 'quit') { break }
        elseif ($op -eq 'capture') {
            $resp = [HMWinPerceptionWorker]::CaptureJpegJson(
                [int]$req['ox'], [int]$req['oy'],
                [int]$req['sw'], [int]$req['sh'],
                [int]$req['dw'], [int]$req['dh']
            )
        } elseif ($op -eq 'backdrop') {
            $resp = [HMWinPerceptionWorker]::CaptureBackdropPngJson(
                [int]$req['ox'], [int]$req['oy'],
                [int]$req['sw'], [int]$req['sh'],
                [int]$req['dw'], [int]$req['dh']
            )
        } elseif ($op -eq 'ocr') {
            $resp = Invoke-HMWinOcr ([int]$req['ox']) ([int]$req['oy']) ([int]$req['sw']) ([int]$req['sh'])
        } elseif ($op -eq 'uia') {
            $resp = [HMWinPerceptionWorker]::InspectUiaJson(
                [long]$req['hwnd'],
                [int]$req['ox'], [int]$req['oy'],
                [int]$req['dw'], [int]$req['dh'],
                [int]$req['depth']
            )
        } else {
            $resp = [HMWinPerceptionWorker]::SerializeError("unknown worker op: $op")
        }
    } catch {
        $resp = [HMWinPerceptionWorker]::SerializeError($_.Exception.Message)
    }
    [Console]::Out.WriteLine($resp)
    [Console]::Out.Flush()
}
"#;

#[derive(Debug, Serialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub(super) enum WorkerRequest {
    Capture {
        ox: i32,
        oy: i32,
        sw: i32,
        sh: i32,
        dw: i32,
        dh: i32,
    },
    Backdrop {
        ox: i32,
        oy: i32,
        sw: i32,
        sh: i32,
        dw: i32,
        dh: i32,
    },
    Ocr {
        ox: i32,
        oy: i32,
        sw: i32,
        sh: i32,
    },
    Uia {
        hwnd: i64,
        ox: i32,
        oy: i32,
        dw: i32,
        dh: i32,
        depth: u8,
    },
}

#[derive(Debug, Deserialize)]
pub(super) struct WorkerCaptureResponse {
    pub ok: bool,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub base64: String,
    #[serde(default)]
    pub width: u32,
    #[serde(default)]
    pub height: u32,
}

#[derive(Debug, Deserialize)]
pub(super) struct WorkerBackdropResponse {
    pub ok: bool,
    #[serde(default)]
    pub base64: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct WorkerOcrBlock {
    pub text: String,
    pub confidence: f32,
    pub nx: f64,
    pub ny: f64,
}

#[derive(Debug, Deserialize)]
pub(super) struct WorkerOcrResponse {
    pub ok: bool,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub blocks: Vec<WorkerOcrBlock>,
}

#[derive(Debug, Deserialize)]
pub(super) struct WorkerStatusEnvelope {
    pub ok: bool,
    #[serde(default)]
    pub error: Option<String>,
}

pub(super) struct PerceptionWorkerProc {
    child: Child,
    stdin: ChildStdin,
    stdout_rx: Receiver<Result<String, String>>,
}

impl PerceptionWorkerProc {
    fn spawn() -> PlatformResult<Self> {
        let encoded_bootstrap = encode_powershell_utf16le_base64(WORKER_BOOTSTRAP_CMD);
        let mut child = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded_bootstrap,
            ])
            .env("HEYMOSS_WORKER_SCRIPT", WIN_PERCEPTION_WORKER_SCRIPT)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| {
                PlatformError::Internal(format!("failed spawning Windows perception worker: {e}"))
            })?;

        let stdin = child.stdin.take().ok_or_else(|| {
            PlatformError::Internal("Windows perception worker missing stdin handle".into())
        })?;
        let stdout = child.stdout.take().ok_or_else(|| {
            PlatformError::Internal("Windows perception worker missing stdout handle".into())
        })?;
        let stderr_tail = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        if let Some(stderr) = child.stderr.take() {
            let tail_ref = std::sync::Arc::clone(&stderr_tail);
            let _ = thread::Builder::new()
                .name("heymoss-win-perception-stderr".into())
                .spawn(move || {
                    let mut reader = BufReader::new(stderr);
                    let mut line = String::new();
                    while let Ok(n) = reader.read_line(&mut line) {
                        if n == 0 {
                            break;
                        }
                        if let Ok(mut buf) = tail_ref.lock() {
                            if buf.len() > 2048 {
                                let keep_from = buf.len().saturating_sub(1024);
                                let trimmed = buf[keep_from..].to_string();
                                *buf = trimmed;
                            }
                            buf.push_str(&line);
                        }
                        line.clear();
                    }
                });
        }

        let (tx, rx) = mpsc::channel::<Result<String, String>>();
        thread::Builder::new()
            .name("heymoss-win-perception-stdout".into())
            .spawn(move || {
                let mut reader = BufReader::new(stdout);
                loop {
                    let mut line = String::new();
                    match reader.read_line(&mut line) {
                        Ok(0) => {
                            let _ = tx.send(Err("worker stdout EOF".into()));
                            break;
                        }
                        Ok(_) => {
                            let trimmed = line.trim_end_matches(['\r', '\n']).to_string();
                            if tx.send(Ok(trimmed)).is_err() {
                                break;
                            }
                        }
                        Err(err) => {
                            let _ = tx.send(Err(format!("worker stdout read error: {err}")));
                            break;
                        }
                    }
                }
            })
            .map_err(|e| {
                PlatformError::Internal(format!(
                    "failed spawning Windows perception stdout reader: {e}"
                ))
            })?;

        let mut proc = Self {
            child,
            stdin,
            stdout_rx: rx,
        };

        // Wait for worker compilation & readiness marker.
        let deadline = std::time::Instant::now() + WORKER_STARTUP_TIMEOUT;
        loop {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            if remaining.is_zero() {
                proc.terminate();
                return Err(PlatformError::Internal(
                    "timed out waiting for Windows perception worker READY marker".into(),
                ));
            }
            match proc.stdout_rx.recv_timeout(remaining) {
                Ok(Ok(line)) => {
                    if line.trim() == WORKER_READY_MARKER {
                        return Ok(proc);
                    }
                }
                Ok(Err(err)) => {
                    proc.terminate();
                    let stderr_msg = stderr_tail
                        .lock()
                        .map(|s| s.trim().to_string())
                        .unwrap_or_default();
                    return Err(PlatformError::Internal(format!(
                        "Windows perception worker failed during startup: {err} | stderr: {stderr_msg}"
                    )));
                }
                Err(_) => {
                    proc.terminate();
                    return Err(PlatformError::Internal(
                        "timed out waiting for Windows perception worker startup".into(),
                    ));
                }
            }
        }
    }

    fn call_raw(&mut self, json_line: &str) -> PlatformResult<String> {
        self.stdin
            .write_all(json_line.as_bytes())
            .and_then(|_| self.stdin.write_all(b"\n"))
            .and_then(|_| self.stdin.flush())
            .map_err(|e| {
                PlatformError::Internal(format!("Windows perception worker write failed: {e}"))
            })?;

        match self.stdout_rx.recv_timeout(WORKER_REQUEST_TIMEOUT) {
            Ok(Ok(line)) => Ok(line),
            Ok(Err(err)) => Err(PlatformError::Internal(format!(
                "Windows perception worker closed unexpectedly: {err}"
            ))),
            Err(_) => Err(PlatformError::Internal(
                "Windows perception worker request timed out".into(),
            )),
        }
    }

    fn terminate(&mut self) {
        let _ = self.stdin.write_all(b"{\"op\":\"quit\"}\n");
        let _ = self.stdin.flush();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for PerceptionWorkerProc {
    fn drop(&mut self) {
        self.terminate();
    }
}

pub(super) struct WindowsPerceptionWorkerClient {
    proc: std::sync::Mutex<Option<PerceptionWorkerProc>>,
}

impl WindowsPerceptionWorkerClient {
    pub fn new() -> Self {
        Self {
            proc: std::sync::Mutex::new(None),
        }
    }

    pub fn request_json(&self, req: &WorkerRequest) -> PlatformResult<String> {
        let payload = serde_json::to_string(req).map_err(|e| {
            PlatformError::Internal(format!("serialize worker request failed: {e}"))
        })?;
        let mut guard = self.proc.lock().map_err(|e| {
            PlatformError::Internal(format!("perception worker lock poisoned: {e}"))
        })?;

        for attempt in 0..2 {
            if guard.is_none() {
                *guard = Some(PerceptionWorkerProc::spawn()?);
            }
            if let Some(worker) = guard.as_mut() {
                match worker.call_raw(&payload) {
                    Ok(line) => return Ok(line),
                    Err(err) => {
                        tracing::warn!(
                            "Windows perception worker attempt {} failed, restarting worker: {err}",
                            attempt + 1
                        );
                        *guard = None;
                        if attempt == 1 {
                            return Err(err);
                        }
                    }
                }
            }
        }

        Err(PlatformError::Internal(
            "Windows perception worker unavailable after restart".into(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn perception_worker_script_fits_within_windows_env_limit() {
        // Windows environment variable value limit is 32,767 UTF-16 code units.
        let utf16_len: usize = WIN_PERCEPTION_WORKER_SCRIPT.encode_utf16().count();
        assert!(
            utf16_len < 28_000,
            "Worker script UTF-16 length {utf16_len} is too close to Windows 32,767 env limit"
        );
    }
}
