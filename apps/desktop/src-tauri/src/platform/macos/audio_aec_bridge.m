#import <Foundation/Foundation.h>
#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/CoreAudio.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

// Defensive FourCC definitions for macOS 14.2+ CoreAudio Process Object APIs
// so older SDK headers still compile cleanly while newer macOS runs them natively.
#ifndef kAudioHardwarePropertyProcessObjectList
static const AudioObjectPropertySelector kHeyMossAudioHardwarePropertyProcessObjectList = 0x70727323; // 'prs#'
#else
static const AudioObjectPropertySelector kHeyMossAudioHardwarePropertyProcessObjectList = kAudioHardwarePropertyProcessObjectList;
#endif

#ifndef kAudioProcessPropertyPID
static const AudioObjectPropertySelector kHeyMossAudioProcessPropertyPID = 0x70706964; // 'ppid'
#else
static const AudioObjectPropertySelector kHeyMossAudioProcessPropertyPID = kAudioProcessPropertyPID;
#endif

#ifndef kAudioProcessPropertyIsRunningOutput
static const AudioObjectPropertySelector kHeyMossAudioProcessPropertyIsRunningOutput = 0x7069726F; // 'piro'
#else
static const AudioObjectPropertySelector kHeyMossAudioProcessPropertyIsRunningOutput = kAudioProcessPropertyIsRunningOutput;
#endif

typedef void (*heymoss_aec_pcm_cb)(
    const float *samples,
    uint32_t frame_count,
    uint32_t sample_rate,
    void *user_data
);

typedef struct {
    AudioUnit au;
    heymoss_aec_pcm_cb on_pcm;
    void *user_data;
    float *scratch;
    uint32_t scratch_cap;
    uint32_t sample_rate;
    _Atomic bool stopped;
    bool output_bus_enabled;
} HeyMossMacAecCtx;

static OSStatus heymoss_vpio_silent_render_cb(
    void *inRefCon,
    AudioUnitRenderActionFlags *ioActionFlags,
    const AudioTimeStamp *inTimeStamp,
    UInt32 inBusNumber,
    UInt32 inNumberFrames,
    AudioBufferList *ioData
) {
    (void)inRefCon;
    (void)inTimeStamp;
    (void)inBusNumber;
    (void)inNumberFrames;
    if (ioData != NULL) {
        for (UInt32 i = 0; i < ioData->mNumberBuffers; i++) {
            if (ioData->mBuffers[i].mData != NULL && ioData->mBuffers[i].mDataByteSize > 0) {
                memset(ioData->mBuffers[i].mData, 0, ioData->mBuffers[i].mDataByteSize);
            }
        }
    }
    if (ioActionFlags != NULL) {
        *ioActionFlags |= kAudioUnitRenderAction_OutputIsSilence;
    }
    return noErr;
}

static OSStatus heymoss_vpio_input_cb(
    void *inRefCon,
    AudioUnitRenderActionFlags *ioActionFlags,
    const AudioTimeStamp *inTimeStamp,
    UInt32 inBusNumber,
    UInt32 inNumberFrames,
    AudioBufferList *ioData
) {
    (void)ioData;
    HeyMossMacAecCtx *ctx = (HeyMossMacAecCtx *)inRefCon;
    if (ctx == NULL || atomic_load(&ctx->stopped) || inNumberFrames == 0) {
        return noErr;
    }

    if (inNumberFrames > ctx->scratch_cap) {
        uint32_t next_cap = inNumberFrames * 2;
        float *grown = (float *)realloc(ctx->scratch, (size_t)next_cap * sizeof(float));
        if (grown == NULL) {
            return kAudio_MemFullError;
        }
        ctx->scratch = grown;
        ctx->scratch_cap = next_cap;
    }

    AudioBufferList abl;
    abl.mNumberBuffers = 1;
    abl.mBuffers[0].mNumberChannels = 1;
    abl.mBuffers[0].mDataByteSize = inNumberFrames * (UInt32)sizeof(float);
    abl.mBuffers[0].mData = ctx->scratch;

    OSStatus status = AudioUnitRender(
        ctx->au,
        ioActionFlags,
        inTimeStamp,
        inBusNumber,
        inNumberFrames,
        &abl
    );
    if (status == noErr && ctx->on_pcm != NULL && !atomic_load(&ctx->stopped)) {
        uint32_t actual_frames = abl.mBuffers[0].mDataByteSize / (uint32_t)sizeof(float);
        if (actual_frames > 0) {
            ctx->on_pcm(ctx->scratch, actual_frames, ctx->sample_rate, ctx->user_data);
        }
    }
    return status;
}

static OSStatus heymoss_configure_vpio_unit(
    HeyMossMacAecCtx *ctx,
    bool enable_output_bus,
    char **out_err
) {
    AudioComponentDescription desc;
    memset(&desc, 0, sizeof(desc));
    desc.componentType = kAudioUnitType_Output;
    desc.componentSubType = kAudioUnitSubType_VoiceProcessingIO;
    desc.componentManufacturer = kAudioUnitManufacturer_Apple;

    AudioComponent comp = AudioComponentFindNext(NULL, &desc);
    if (comp == NULL) {
        if (out_err != NULL) {
            *out_err = strdup("macOS VoiceProcessingIO AudioComponent not found");
        }
        return -1;
    }

    AudioUnit au = NULL;
    OSStatus st = AudioComponentInstanceNew(comp, &au);
    if (st != noErr || au == NULL) {
        if (out_err != NULL) {
            *out_err = strdup([[NSString stringWithFormat:@"AudioComponentInstanceNew failed (%d)", (int)st] UTF8String]);
        }
        return st != noErr ? st : -1;
    }

    UInt32 enableInput = 1;
    st = AudioUnitSetProperty(
        au,
        kAudioOutputUnitProperty_EnableIO,
        kAudioUnitScope_Input,
        1,
        &enableInput,
        sizeof(enableInput)
    );
    if (st != noErr) {
        AudioComponentInstanceDispose(au);
        if (out_err != NULL) {
            *out_err = strdup([[NSString stringWithFormat:@"EnableIO(input) failed (%d)", (int)st] UTF8String]);
        }
        return st;
    }

    UInt32 enableOutput = enable_output_bus ? 1 : 0;
    st = AudioUnitSetProperty(
        au,
        kAudioOutputUnitProperty_EnableIO,
        kAudioUnitScope_Output,
        0,
        &enableOutput,
        sizeof(enableOutput)
    );
    if (st != noErr) {
        AudioComponentInstanceDispose(au);
        if (out_err != NULL) {
            *out_err = strdup([[NSString stringWithFormat:@"EnableIO(output=%u) failed (%d)", (unsigned)enableOutput, (int)st] UTF8String]);
        }
        return st;
    }

    // Ensure voice processing (system-wide AEC + noise suppression) and AGC are active.
    UInt32 bypassVp = 0;
    (void)AudioUnitSetProperty(
        au,
        kAUVoiceIOProperty_BypassVoiceProcessing,
        kAudioUnitScope_Global,
        0,
        &bypassVp,
        sizeof(bypassVp)
    );

    UInt32 enableAgc = 1;
    (void)AudioUnitSetProperty(
        au,
        kAUVoiceIOProperty_VoiceProcessingEnableAGC,
        kAudioUnitScope_Global,
        0,
        &enableAgc,
        sizeof(enableAgc)
    );

    // On macOS 14+ (Sonoma), minimize ducking of other apps' music/video while keeping AEC active.
    if (@available(macOS 14.0, *)) {
        AUVoiceIOOtherAudioDuckingConfiguration duckCfg;
        duckCfg.mEnableAdvancedDucking = false;
        duckCfg.mDuckingLevel = kAUVoiceIOOtherAudioDuckingLevelMin;
        (void)AudioUnitSetProperty(
            au,
            kAUVoiceIOProperty_OtherAudioDuckingConfiguration,
            kAudioUnitScope_Global,
            0,
            &duckCfg,
            sizeof(duckCfg)
        );
    }

    // Request crisp 16kHz mono float32 PCM directly from VoiceProcessingIO's internal converter.
    AudioStreamBasicDescription streamFmt;
    memset(&streamFmt, 0, sizeof(streamFmt));
    streamFmt.mSampleRate = 16000.0;
    streamFmt.mFormatID = kAudioFormatLinearPCM;
    streamFmt.mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked;
    streamFmt.mBytesPerPacket = sizeof(float);
    streamFmt.mFramesPerPacket = 1;
    streamFmt.mBytesPerFrame = sizeof(float);
    streamFmt.mChannelsPerFrame = 1;
    streamFmt.mBitsPerChannel = 32;

    st = AudioUnitSetProperty(
        au,
        kAudioUnitProperty_StreamFormat,
        kAudioUnitScope_Output,
        1,
        &streamFmt,
        sizeof(streamFmt)
    );
    if (st != noErr) {
        AudioComponentInstanceDispose(au);
        if (out_err != NULL) {
            *out_err = strdup([[NSString stringWithFormat:@"StreamFormat(bus 1 output) failed (%d)", (int)st] UTF8String]);
        }
        return st;
    }

    if (enable_output_bus) {
        st = AudioUnitSetProperty(
            au,
            kAudioUnitProperty_StreamFormat,
            kAudioUnitScope_Input,
            0,
            &streamFmt,
            sizeof(streamFmt)
        );
        if (st != noErr) {
            AudioComponentInstanceDispose(au);
            if (out_err != NULL) {
                *out_err = strdup([[NSString stringWithFormat:@"StreamFormat(bus 0 input) failed (%d)", (int)st] UTF8String]);
            }
            return st;
        }

        AURenderCallbackStruct silentCb;
        silentCb.inputProc = heymoss_vpio_silent_render_cb;
        silentCb.inputProcRefCon = ctx;
        st = AudioUnitSetProperty(
            au,
            kAudioUnitProperty_SetRenderCallback,
            kAudioUnitScope_Input,
            0,
            &silentCb,
            sizeof(silentCb)
        );
        if (st != noErr) {
            AudioComponentInstanceDispose(au);
            if (out_err != NULL) {
                *out_err = strdup([[NSString stringWithFormat:@"SetRenderCallback(bus 0) failed (%d)", (int)st] UTF8String]);
            }
            return st;
        }
    }

    AURenderCallbackStruct inputCb;
    inputCb.inputProc = heymoss_vpio_input_cb;
    inputCb.inputProcRefCon = ctx;
    st = AudioUnitSetProperty(
        au,
        kAudioOutputUnitProperty_SetInputCallback,
        kAudioUnitScope_Global,
        1,
        &inputCb,
        sizeof(inputCb)
    );
    if (st != noErr) {
        AudioComponentInstanceDispose(au);
        if (out_err != NULL) {
            *out_err = strdup([[NSString stringWithFormat:@"SetInputCallback failed (%d)", (int)st] UTF8String]);
        }
        return st;
    }

    ctx->au = au;
    ctx->sample_rate = 16000;
    ctx->output_bus_enabled = enable_output_bus;

    st = AudioUnitInitialize(au);
    if (st != noErr) {
        ctx->au = NULL;
        AudioComponentInstanceDispose(au);
        if (out_err != NULL) {
            *out_err = strdup([[NSString stringWithFormat:@"AudioUnitInitialize failed (%d)", (int)st] UTF8String]);
        }
        return st;
    }

    st = AudioOutputUnitStart(au);
    if (st != noErr) {
        ctx->au = NULL;
        AudioUnitUninitialize(au);
        AudioComponentInstanceDispose(au);
        if (out_err != NULL) {
            *out_err = strdup([[NSString stringWithFormat:@"AudioOutputUnitStart failed (%d)", (int)st] UTF8String]);
        }
        return st;
    }

    return noErr;
}

/// Starts a macOS system-wide echo-cancelled (VoiceProcessingIO) microphone stream.
/// Tries input-only first (minimal audio graph footprint), automatically falling back
/// to silent output bus mode if the active audio hardware requires it.
void *heymoss_macos_aec_start(
    heymoss_aec_pcm_cb on_pcm,
    void *user_data,
    char **out_err
) {
    @autoreleasepool {
        if (out_err != NULL) {
            *out_err = NULL;
        }
        if (on_pcm == NULL) {
            if (out_err != NULL) {
                *out_err = strdup("on_pcm callback must not be NULL");
            }
            return NULL;
        }

        HeyMossMacAecCtx *ctx = (HeyMossMacAecCtx *)calloc(1, sizeof(HeyMossMacAecCtx));
        if (ctx == NULL) {
            if (out_err != NULL) {
                *out_err = strdup("Out of memory allocating AEC context");
            }
            return NULL;
        }

        ctx->on_pcm = on_pcm;
        ctx->user_data = user_data;
        ctx->scratch_cap = 4096;
        ctx->scratch = (float *)calloc(ctx->scratch_cap, sizeof(float));
        atomic_init(&ctx->stopped, false);
        if (ctx->scratch == NULL) {
            free(ctx);
            if (out_err != NULL) {
                *out_err = strdup("Out of memory allocating AEC PCM scratch buffer");
            }
            return NULL;
        }

        // First attempt: enable output bus with silent render callback so macOS VoiceProcessingIO
        // unconditionally binds the system output reference path for reliable acoustic echo cancellation.
        char *err1 = NULL;
        OSStatus st = heymoss_configure_vpio_unit(ctx, true, &err1);
        if (st == noErr) {
            if (err1 != NULL) free(err1);
            return (void *)ctx;
        }

        // Fallback: input-only VPIO (useful on headless/input-only audio setups with no output device).
        char *err2 = NULL;
        st = heymoss_configure_vpio_unit(ctx, false, &err2);
        if (st == noErr) {
            if (err1 != NULL) free(err1);
            if (err2 != NULL) free(err2);
            return (void *)ctx;
        }

        if (out_err != NULL) {
            *out_err = err2 != NULL ? err2 : err1;
            if (*out_err == err2 && err1 != NULL) free(err1);
        } else {
            if (err1 != NULL) free(err1);
            if (err2 != NULL) free(err2);
        }
        free(ctx->scratch);
        free(ctx);
        return NULL;
    }
}

void heymoss_macos_aec_stop(void *handle) {
    if (handle == NULL) {
        return;
    }
    @autoreleasepool {
        HeyMossMacAecCtx *ctx = (HeyMossMacAecCtx *)handle;
        atomic_store(&ctx->stopped, true);
        if (ctx->au != NULL) {
            AudioOutputUnitStop(ctx->au);
            AudioUnitUninitialize(ctx->au);
            AudioComponentInstanceDispose(ctx->au);
            ctx->au = NULL;
        }
        if (ctx->scratch != NULL) {
            free(ctx->scratch);
            ctx->scratch = NULL;
        }
        free(ctx);
    }
}

/// Zero-permission check of whether any OTHER application on macOS is actively
/// playing audio (video, music, calls, etc.), strictly ignoring HeyMoss's own PID.
int32_t heymoss_macos_is_system_audio_playing(void) {
    @autoreleasepool {
        // Preferred path on macOS 14.2+: enumerate CoreAudio process objects so we
        // exclude our own PID (whose VoiceProcessingIO silent output bus must not self-trigger).
        if (@available(macOS 14.2, *)) {
            AudioObjectPropertyAddress listAddr = {
                kHeyMossAudioHardwarePropertyProcessObjectList,
                kAudioObjectPropertyScopeGlobal,
                kAudioObjectPropertyElementMain
            };
            UInt32 dataSize = 0;
            OSStatus st = AudioObjectGetPropertyDataSize(
                kAudioObjectSystemObject,
                &listAddr,
                0,
                NULL,
                &dataSize
            );
            if (st == noErr && dataSize >= sizeof(AudioObjectID)) {
                uint32_t count = dataSize / (uint32_t)sizeof(AudioObjectID);
                AudioObjectID *objs = (AudioObjectID *)malloc(dataSize);
                if (objs != NULL) {
                    st = AudioObjectGetPropertyData(
                        kAudioObjectSystemObject,
                        &listAddr,
                        0,
                        NULL,
                        &dataSize,
                        objs
                    );
                    int32_t other_playing = 0;
                    if (st == noErr) {
                        pid_t self_pid = getpid();
                        AudioObjectPropertyAddress pidAddr = {
                            kHeyMossAudioProcessPropertyPID,
                            kAudioObjectPropertyScopeGlobal,
                            kAudioObjectPropertyElementMain
                        };
                        AudioObjectPropertyAddress runAddr = {
                            kHeyMossAudioProcessPropertyIsRunningOutput,
                            kAudioObjectPropertyScopeGlobal,
                            kAudioObjectPropertyElementMain
                        };
                        for (uint32_t i = 0; i < count; i++) {
                            pid_t proc_pid = 0;
                            UInt32 pidSize = sizeof(proc_pid);
                            if (AudioObjectGetPropertyData(objs[i], &pidAddr, 0, NULL, &pidSize, &proc_pid) != noErr) {
                                continue;
                            }
                            if (proc_pid == self_pid || proc_pid <= 0) {
                                continue;
                            }
                            UInt32 isRunningOut = 0;
                            UInt32 runSize = sizeof(isRunningOut);
                            if (AudioObjectGetPropertyData(objs[i], &runAddr, 0, NULL, &runSize, &isRunningOut) == noErr
                                && isRunningOut != 0) {
                                other_playing = 1;
                                break;
                            }
                        }
                    }
                    free(objs);
                    return other_playing;
                }
            }
        }

        // Fallback for macOS < 14.2: query default output device running state.
        AudioDeviceID defaultOut = kAudioObjectUnknown;
        UInt32 devSize = sizeof(defaultOut);
        AudioObjectPropertyAddress devAddr = {
            kAudioHardwarePropertyDefaultOutputDevice,
            kAudioObjectPropertyScopeGlobal,
            kAudioObjectPropertyElementMain
        };
        if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &devAddr, 0, NULL, &devSize, &defaultOut) != noErr
            || defaultOut == kAudioObjectUnknown) {
            return 0;
        }
        UInt32 running = 0;
        UInt32 runSize = sizeof(running);
        AudioObjectPropertyAddress runAddr = {
            kAudioDevicePropertyDeviceIsRunningSomewhere,
            kAudioObjectPropertyScopeGlobal,
            kAudioObjectPropertyElementMain
        };
        if (AudioObjectGetPropertyData(defaultOut, &runAddr, 0, NULL, &runSize, &running) != noErr) {
            return 0;
        }
        return running != 0 ? 1 : 0;
    }
}
