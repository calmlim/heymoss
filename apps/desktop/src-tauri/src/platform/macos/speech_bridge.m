#import <Foundation/Foundation.h>
#import <AVFoundation/AVFoundation.h>
#import <Speech/Speech.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static char *heymoss_dup_nsstring(NSString *str) {
    if (!str) {
        return NULL;
    }
    const char *utf8 = [str UTF8String];
    if (!utf8) {
        return NULL;
    }
    return strdup(utf8);
}

static BOOL heymoss_has_speech_usage_description(void) {
    id desc = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"NSSpeechRecognitionUsageDescription"];
    return (desc != nil && [desc isKindOfClass:[NSString class]] && [(NSString *)desc length] > 0);
}

void heymoss_macos_free_cstr(char *ptr) {
    if (ptr != NULL) {
        free(ptr);
    }
}

/// Returns:
/// 0 = NotDetermined, 1 = Denied, 2 = Restricted, 3 = Authorized, -1 = Unavailable/NoInfoPlist
int32_t heymoss_macos_speech_auth_status(void) {
    @autoreleasepool {
        if (!heymoss_has_speech_usage_description()) {
            return -1;
        }
        SFSpeechRecognizerAuthorizationStatus st = [SFSpeechRecognizer authorizationStatus];
        switch (st) {
            case SFSpeechRecognizerAuthorizationStatusNotDetermined:
                return 0;
            case SFSpeechRecognizerAuthorizationStatusDenied:
                return 1;
            case SFSpeechRecognizerAuthorizationStatusRestricted:
                return 2;
            case SFSpeechRecognizerAuthorizationStatusAuthorized:
                return 3;
            default:
                return 0;
        }
    }
}

/// Requests macOS Speech Recognition TCC authorization safely (never crashes if Info.plist key is absent).
/// Returns 3 when Authorized, 1 Denied, 2 Restricted, 0 NotDetermined/timeout, -1 missing Info.plist.
/// Must be called off the main thread when status is NotDetermined; if invoked on the main thread
/// it triggers authorization asynchronously and returns immediately without deadlocking the UI.
int32_t heymoss_macos_request_speech_auth(void) {
    @autoreleasepool {
        if (!heymoss_has_speech_usage_description()) {
            return -1;
        }
        SFSpeechRecognizerAuthorizationStatus current = [SFSpeechRecognizer authorizationStatus];
        if (current == SFSpeechRecognizerAuthorizationStatusAuthorized) {
            return 3;
        }
        if (current == SFSpeechRecognizerAuthorizationStatusDenied) {
            return 1;
        }
        if (current == SFSpeechRecognizerAuthorizationStatusRestricted) {
            return 2;
        }

        if ([NSThread isMainThread]) {
            [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus _status) {
                (void)_status;
            }];
            return 0;
        }

        __block SFSpeechRecognizerAuthorizationStatus resolved = current;
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus status) {
            resolved = status;
            dispatch_semaphore_signal(sem);
        }];
        dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(12 * NSEC_PER_SEC));
        dispatch_semaphore_wait(sem, timeout);

        switch (resolved) {
            case SFSpeechRecognizerAuthorizationStatusAuthorized:
                return 3;
            case SFSpeechRecognizerAuthorizationStatusDenied:
                return 1;
            case SFSpeechRecognizerAuthorizationStatusRestricted:
                return 2;
            default:
                return 0;
        }
    }
}

/// Non-blocking prompt trigger safe to invoke from UI/settings actions without blocking.
void heymoss_macos_trigger_speech_auth_async(void) {
    @autoreleasepool {
        if (!heymoss_has_speech_usage_description()) {
            return;
        }
        if ([SFSpeechRecognizer authorizationStatus] == SFSpeechRecognizerAuthorizationStatusNotDetermined) {
            [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus _status) {
                (void)_status;
            }];
        }
    }
}

static BOOL heymoss_run_recognition_once(
    SFSpeechRecognizer *recognizer,
    NSURL *fileURL,
    BOOL requireOnDevice,
    NSString **outTranscript,
    NSString **outErrMsg,
    BOOL *outNoSpeech
) {
    SFSpeechURLRecognitionRequest *request = [[SFSpeechURLRecognitionRequest alloc] initWithURL:fileURL];
    request.shouldReportPartialResults = NO;
    if (@available(macOS 10.15, *)) {
        request.requiresOnDeviceRecognition = requireOnDevice;
    }
    if (@available(macOS 13.0, *)) {
        request.addsPunctuation = YES;
    }

    __block NSString *bestText = nil;
    __block NSError *taskError = nil;
    __block BOOL finished = NO;
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);

    SFSpeechRecognitionTask *task = [recognizer recognitionTaskWithRequest:request
                                                             resultHandler:^(SFSpeechRecognitionResult * _Nullable result,
                                                                             NSError * _Nullable error) {
        if (result != nil) {
            NSString *candidate = result.bestTranscription.formattedString;
            if (candidate.length > 0) {
                bestText = [candidate copy];
            }
            if (result.isFinal) {
                finished = YES;
                dispatch_semaphore_signal(sem);
                return;
            }
        }
        if (error != nil) {
            taskError = error;
            finished = YES;
            dispatch_semaphore_signal(sem);
        }
    }];

    dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(14 * NSEC_PER_SEC));
    long waitRes = dispatch_semaphore_wait(sem, timeout);
    if (waitRes != 0 || !finished) {
        [task cancel];
        if (bestText.length > 0) {
            *outTranscript = bestText;
            return YES;
        }
        *outErrMsg = @"macOS Speech recognition timed out";
        return NO;
    }

    if (bestText.length > 0) {
        *outTranscript = bestText;
        return YES;
    }

    if (taskError != nil) {
        // Apple Speech error code 1110 / 203 often denotes silence / no speech detected
        if (taskError.code == 1110 || taskError.code == 203 ||
            [[taskError.localizedDescription lowercaseString] containsString:@"no speech"]) {
            *outNoSpeech = YES;
            *outTranscript = @"";
            return YES;
        }
        *outErrMsg = taskError.localizedDescription ?: @"macOS Speech recognition error";
        return NO;
    }

    *outTranscript = @"";
    return YES;
}

/// Transcribes a local 16kHz WAV file using Apple's native Speech.framework (preferring on-device offline model).
/// Return codes:
///   0 = success (out_text populated, may be empty string on silence)
///   1 = permission denied / missing Info.plist usage description
///   2 = recognizer unavailable for requested locale
///   3 = transcription error / timeout
int32_t heymoss_macos_transcribe_wav(
    const char *wav_path,
    const char *locale_id,
    char **out_text,
    char **out_error,
    int32_t *out_used_on_device
) {
    if (out_text) *out_text = NULL;
    if (out_error) *out_error = NULL;
    if (out_used_on_device) *out_used_on_device = 0;

    @autoreleasepool {
        if (!wav_path || wav_path[0] == '\0') {
            if (out_error) *out_error = heymoss_dup_nsstring(@"Empty WAV file path");
            return 3;
        }

        if (!heymoss_has_speech_usage_description()) {
            if (out_error) {
                *out_error = heymoss_dup_nsstring(
                    @"Missing NSSpeechRecognitionUsageDescription in host bundle; cannot invoke macOS Speech framework."
                );
            }
            return 1;
        }

        int32_t auth = heymoss_macos_request_speech_auth();
        if (auth != 3) {
            if (out_error) {
                *out_error = heymoss_dup_nsstring(
                    @"未获得 macOS「语音识别」权限，请在 系统设置 → 隐私与安全性 → 语音识别 中允许 HeyMoss（开发态请允许启动它的终端）。"
                );
            }
            return 1;
        }

        NSString *localeStr = (locale_id && locale_id[0] != '\0')
            ? [NSString stringWithUTF8String:locale_id]
            : @"zh-CN";
        NSLocale *locale = [NSLocale localeWithLocaleIdentifier:localeStr];
        SFSpeechRecognizer *recognizer = [[SFSpeechRecognizer alloc] initWithLocale:locale];
        if (!recognizer) {
            recognizer = [[SFSpeechRecognizer alloc] init];
        }
        if (!recognizer || !recognizer.isAvailable) {
            if (out_error) {
                *out_error = heymoss_dup_nsstring(
                    @"macOS 系统语音识别服务当前不可用，请检查「系统设置 → 键盘 → 听写」是否已启用，或切换至云端 STT。"
                );
            }
            return 2;
        }

        NSString *pathStr = [NSString stringWithUTF8String:wav_path];
        NSURL *fileURL = [NSURL fileURLWithPath:pathStr];

        BOOL canOnDevice = NO;
        if (@available(macOS 10.15, *)) {
            canOnDevice = recognizer.supportsOnDeviceRecognition;
        }

        NSString *transcript = nil;
        NSString *errMsg = nil;
        BOOL noSpeech = NO;

        if (canOnDevice) {
            BOOL ok = heymoss_run_recognition_once(recognizer, fileURL, YES, &transcript, &errMsg, &noSpeech);
            if (ok) {
                if (out_used_on_device) *out_used_on_device = 1;
                if (out_text) *out_text = heymoss_dup_nsstring(transcript ?: @"");
                return 0;
            }
            // Fallback once to Apple dictation service if on-device model asset is not downloaded yet
            transcript = nil;
            errMsg = nil;
            noSpeech = NO;
        }

        BOOL ok = heymoss_run_recognition_once(recognizer, fileURL, NO, &transcript, &errMsg, &noSpeech);
        if (ok) {
            if (out_used_on_device) *out_used_on_device = 0;
            if (out_text) *out_text = heymoss_dup_nsstring(transcript ?: @"");
            return 0;
        }

        if (out_error) {
            *out_error = heymoss_dup_nsstring(errMsg ?: @"macOS Speech recognition failed");
        }
        return 3;
    }
}

typedef void (*heymoss_stream_stt_cb)(const char *text, int32_t is_final, void *user_data);

@interface HeyMossLiveSpeechSession : NSObject
@property (nonatomic, strong) NSLock *stateLock;
@property (nonatomic, strong) SFSpeechRecognizer *recognizer;
@property (nonatomic, strong) SFSpeechAudioBufferRecognitionRequest *request;
@property (nonatomic, strong) SFSpeechRecognitionTask *task;
@property (nonatomic, strong) AVAudioFormat *pcmFormat;
@property (nonatomic, strong) dispatch_semaphore_t finalSem;
@property (nonatomic, copy) NSString *bestText;
@property (nonatomic, assign) BOOL closed;
@property (nonatomic, assign) BOOL finished;
@property (nonatomic, assign) heymoss_stream_stt_cb callback;
@property (nonatomic, assign) void *userData;
@end

@implementation HeyMossLiveSpeechSession
@end

/// Starts a real-time macOS SFSpeechAudioBufferRecognitionRequest streaming session
/// accepting 16kHz mono float32 PCM chunks and emitting incremental partial transcripts.
/// Returns NULL when permission/recognizer is unavailable (caller gracefully falls back).
void *heymoss_macos_stream_stt_start(
    const char *locale_id,
    heymoss_stream_stt_cb callback,
    void *user_data,
    char **out_error
) {
    if (out_error) *out_error = NULL;
    @autoreleasepool {
        if (!heymoss_has_speech_usage_description()) {
            if (out_error) {
                *out_error = heymoss_dup_nsstring(@"Missing NSSpeechRecognitionUsageDescription");
            }
            return NULL;
        }

        // Non-blocking authorization check: trigger system prompt if NotDetermined,
        // and gracefully fall back if not yet Authorized.
        SFSpeechRecognizerAuthorizationStatus auth = [SFSpeechRecognizer authorizationStatus];
        if (auth == SFSpeechRecognizerAuthorizationStatusNotDetermined) {
            heymoss_macos_trigger_speech_auth_async();
            return NULL;
        }
        if (auth != SFSpeechRecognizerAuthorizationStatusAuthorized) {
            if (out_error) {
                *out_error = heymoss_dup_nsstring(
                    @"未获得 macOS「语音识别」权限，请在 系统设置 → 隐私与安全性 → 语音识别 中允许 HeyMoss。"
                );
            }
            return NULL;
        }

        NSString *localeStr = (locale_id && locale_id[0] != '\0')
            ? [NSString stringWithUTF8String:locale_id]
            : @"zh-CN";
        NSLocale *locale = [NSLocale localeWithLocaleIdentifier:localeStr];
        SFSpeechRecognizer *recognizer = [[SFSpeechRecognizer alloc] initWithLocale:locale];
        if (!recognizer) {
            recognizer = [[SFSpeechRecognizer alloc] init];
        }
        if (!recognizer || !recognizer.isAvailable) {
            return NULL;
        }

        AVAudioFormat *fmt = [[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatFloat32
                                                              sampleRate:16000.0
                                                                channels:1
                                                             interleaved:NO];
        if (!fmt) {
            return NULL;
        }

        SFSpeechAudioBufferRecognitionRequest *request = [[SFSpeechAudioBufferRecognitionRequest alloc] init];
        request.shouldReportPartialResults = YES;
        // Leave `requiresOnDeviceRecognition` at system default (NO): macOS automatically
        // prefers downloaded on-device models when present and seamlessly falls back to
        // Apple dictation when offline language assets aren't installed yet.
        if (@available(macOS 13.0, *)) {
            request.addsPunctuation = YES;
        }

        HeyMossLiveSpeechSession *session = [[HeyMossLiveSpeechSession alloc] init];
        session.stateLock = [[NSLock alloc] init];
        session.recognizer = recognizer;
        session.request = request;
        session.pcmFormat = fmt;
        session.finalSem = dispatch_semaphore_create(0);
        session.bestText = @"";
        session.closed = NO;
        session.finished = NO;
        session.callback = callback;
        session.userData = user_data;

        __weak HeyMossLiveSpeechSession *weakSession = session;
        session.task = [recognizer recognitionTaskWithRequest:request
                                                resultHandler:^(SFSpeechRecognitionResult * _Nullable result,
                                                                NSError * _Nullable error) {
            HeyMossLiveSpeechSession *s = weakSession;
            if (!s) return;

            BOOL shouldSignal = NO;

            [s.stateLock lock];
            if (result != nil) {
                NSString *candidate = result.bestTranscription.formattedString;
                if (candidate.length > 0) {
                    s.bestText = [candidate copy];
                    if (!s.closed && s.callback != NULL) {
                        const char *utf8 = [s.bestText UTF8String];
                        if (utf8 != NULL) {
                            // Invoke lightweight non-reentrant Rust callback under lock so
                            // finish()/cancel() guarantees zero in-flight userData access on return.
                            s.callback(utf8, result.isFinal ? 1 : 0, s.userData);
                        }
                    }
                }
                if (result.isFinal && !s.finished) {
                    s.finished = YES;
                    shouldSignal = YES;
                }
            }
            if (error != nil && !s.finished) {
                s.finished = YES;
                shouldSignal = YES;
            }
            [s.stateLock unlock];

            if (shouldSignal) {
                dispatch_semaphore_signal(s.finalSem);
            }
        }];

        return (__bridge_retained void *)session;
    }
}

void heymoss_macos_stream_stt_push_pcm(void *handle, const float *samples, int32_t count) {
    if (handle == NULL || samples == NULL || count <= 0) return;
    @autoreleasepool {
        HeyMossLiveSpeechSession *session = (__bridge HeyMossLiveSpeechSession *)handle;
        [session.stateLock lock];
        BOOL closed = session.closed;
        SFSpeechAudioBufferRecognitionRequest *req = session.request;
        AVAudioFormat *fmt = session.pcmFormat;
        [session.stateLock unlock];
        if (closed || !req || !fmt) return;

        AVAudioFrameCount frames = (AVAudioFrameCount)count;
        AVAudioPCMBuffer *buf = [[AVAudioPCMBuffer alloc] initWithPCMFormat:fmt frameCapacity:frames];
        if (!buf) return;
        buf.frameLength = frames;
        float *dst = buf.floatChannelData ? buf.floatChannelData[0] : NULL;
        if (dst != NULL) {
            memcpy(dst, samples, (size_t)count * sizeof(float));
            [req appendAudioPCMBuffer:buf];
        }
    }
}

/// Ends audio input, waits briefly (up to 1.2s) for final settling, detaches callback,
/// releases the session, and populates `out_text` with the best recognized transcript.
int32_t heymoss_macos_stream_stt_finish(void *handle, char **out_text) {
    if (out_text) *out_text = NULL;
    if (handle == NULL) return 0;
    @autoreleasepool {
        HeyMossLiveSpeechSession *session = (__bridge_transfer HeyMossLiveSpeechSession *)handle;

        // End audio first while callback can still capture the final transcription
        [session.stateLock lock];
        SFSpeechAudioBufferRecognitionRequest *req = session.request;
        BOOL alreadyDone = session.finished;
        [session.stateLock unlock];

        if (req) {
            [req endAudio];
        }
        if (!alreadyDone) {
            dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1200 * NSEC_PER_MSEC));
            dispatch_semaphore_wait(session.finalSem, timeout);
        }

        NSString *finalText = nil;
        SFSpeechRecognitionTask *taskToStop = nil;
        [session.stateLock lock];
        session.closed = YES;
        session.callback = NULL;
        session.userData = NULL;
        finalText = [session.bestText copy];
        taskToStop = session.task;
        [session.stateLock unlock];

        if (taskToStop) {
            [taskToStop finish];
        }
        if (out_text && finalText.length > 0) {
            *out_text = heymoss_dup_nsstring(finalText);
        }
        return 0;
    }
}

void heymoss_macos_stream_stt_cancel(void *handle) {
    if (handle == NULL) return;
    @autoreleasepool {
        HeyMossLiveSpeechSession *session = (__bridge_transfer HeyMossLiveSpeechSession *)handle;
        SFSpeechRecognitionTask *taskToCancel = nil;
        SFSpeechAudioBufferRecognitionRequest *req = nil;
        [session.stateLock lock];
        session.closed = YES;
        session.callback = NULL;
        session.userData = NULL;
        taskToCancel = session.task;
        req = session.request;
        [session.stateLock unlock];

        if (req) {
            [req endAudio];
        }
        if (taskToCancel) {
            [taskToCancel cancel];
        }
    }
}
