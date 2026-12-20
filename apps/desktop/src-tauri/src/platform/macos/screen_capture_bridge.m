#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <os/lock.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static char *heymoss_cap_strdup(NSString *s) {
    if (!s) return NULL;
    const char *utf8 = [s UTF8String];
    if (!utf8) return NULL;
    size_t len = strlen(utf8);
    char *copy = (char *)malloc(len + 1);
    if (!copy) return NULL;
    memcpy(copy, utf8, len + 1);
    return copy;
}

void heymoss_macos_capture_free_bytes(uint8_t *ptr) {
    if (ptr) free(ptr);
}

void heymoss_macos_capture_free_cstr(char *ptr) {
    if (ptr) free(ptr);
}

static double heymoss_display_scale_factor(CGDirectDisplayID display_id) {
    CGDisplayModeRef mode = CGDisplayCopyDisplayMode(display_id);
    if (!mode) return 2.0;
    size_t pw = CGDisplayModeGetPixelWidth(mode);
    size_t lw = CGDisplayModeGetWidth(mode);
    CGDisplayModeRelease(mode);
    if (lw == 0 || pw == 0) return 2.0;
    double scale = (double)pw / (double)lw;
    if (scale < 1.0) scale = 1.0;
    if (scale > 4.0) scale = 4.0;
    return scale;
}

#if defined(__MAC_OS_X_VERSION_MAX_ALLOWED) && __MAC_OS_X_VERSION_MAX_ALLOWED >= 140000

// Short-lived (2.5s) cache of SCShareableContent displays so back-to-back captures
// (such as pre/post click patch verification) avoid redundant XPC enumeration while
// staying resilient to display hot-plug changes.
static NSArray<SCDisplay *> *g_cached_displays API_AVAILABLE(macos(14.0)) = nil;
static NSArray<SCWindow *> *g_cached_self_windows API_AVAILABLE(macos(14.0)) = nil;
static CFAbsoluteTime g_cached_displays_at = 0.0;
static dispatch_queue_t heymoss_cap_cache_queue(void) {
    static dispatch_queue_t q = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        q = dispatch_queue_create("ai.heymoss.screencapture.cache", DISPATCH_QUEUE_SERIAL);
    });
    return q;
}

static void heymoss_invalidate_display_cache(void) API_AVAILABLE(macos(14.0)) {
    dispatch_sync(heymoss_cap_cache_queue(), ^{
        g_cached_displays = nil;
        g_cached_self_windows = nil;
        g_cached_displays_at = 0.0;
    });
}

static NSArray<SCWindow *> *heymoss_collect_self_windows(SCShareableContent *content) API_AVAILABLE(macos(14.0)) {
    pid_t selfPid = getpid();
    NSMutableArray<SCWindow *> *mine = [NSMutableArray array];
    for (SCWindow *w in content.windows) {
        if (w.owningApplication && w.owningApplication.processID == selfPid) {
            [mine addObject:w];
        }
    }
    return [mine copy];
}

static SCDisplay *heymoss_find_sc_display(
    CGDirectDisplayID target_id,
    BOOL force_refresh,
    NSArray<SCWindow *> **out_self_windows,
    NSString **out_err
) API_AVAILABLE(macos(14.0)) {
    __block NSArray<SCDisplay *> *displays = nil;
    __block NSArray<SCWindow *> *selfWins = nil;
    if (!force_refresh) {
        dispatch_sync(heymoss_cap_cache_queue(), ^{
            if (g_cached_displays && (CFAbsoluteTimeGetCurrent() - g_cached_displays_at) < 10.0) {
                displays = g_cached_displays;
                selfWins = g_cached_self_windows;
            }
        });
    }

    if (!displays) {
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        __block NSArray<SCDisplay *> *fetched = nil;
        __block NSArray<SCWindow *> *fetchedSelfWins = nil;
        __block NSError *fetchErr = nil;

        [SCShareableContent getShareableContentExcludingDesktopWindows:NO
                                                   onScreenWindowsOnly:YES
                                                     completionHandler:^(SCShareableContent *content, NSError *error) {
            if (error) {
                fetchErr = error;
            } else if (content) {
                NSArray<SCDisplay *> *copy = [content.displays copy];
                NSArray<SCWindow *> *mine = heymoss_collect_self_windows(content);
                fetched = copy;
                fetchedSelfWins = mine;
                dispatch_async(heymoss_cap_cache_queue(), ^{
                    g_cached_displays = copy;
                    g_cached_self_windows = mine;
                    g_cached_displays_at = CFAbsoluteTimeGetCurrent();
                });
            }
            dispatch_semaphore_signal(sem);
        }];

        dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2.6 * NSEC_PER_SEC));
        if (dispatch_semaphore_wait(sem, timeout) != 0) {
            if (out_err) *out_err = @"ScreenCaptureKit shareable content timed out";
            return nil;
        }
        if (fetchErr || !fetched || fetched.count == 0) {
            if (out_err) {
                *out_err = fetchErr.localizedDescription ?: @"No shareable displays available";
            }
            return nil;
        }
        displays = fetched;
        selfWins = fetchedSelfWins;
    }

    if (out_self_windows) {
        *out_self_windows = selfWins ?: @[];
    }

    if (target_id != 0) {
        for (SCDisplay *d in displays) {
            if (d.displayID == target_id) {
                return d;
            }
        }
        // Display topology may have changed; retry once bypassing cache
        if (!force_refresh) {
            return heymoss_find_sc_display(target_id, YES, out_self_windows, out_err);
        }
    }

    CGDirectDisplayID main_id = CGMainDisplayID();
    for (SCDisplay *d in displays) {
        if (d.displayID == main_id) {
            return d;
        }
    }
    return displays.firstObject;
}

static CGImageRef heymoss_capture_sc_cgimage(
    CGDirectDisplayID cg_display_id,
    double src_nx,
    double src_ny,
    double src_nw,
    double src_nh,
    size_t target_w,
    size_t target_h,
    BOOL is_full_display,
    NSString **out_err
) API_AVAILABLE(macos(14.0)) {
    for (int attempt = 0; attempt < 2; attempt++) {
        NSString *findErr = nil;
        NSArray<SCWindow *> *selfWins = nil;
        SCDisplay *display = heymoss_find_sc_display(cg_display_id, attempt > 0, &selfWins, &findErr);
        if (!display) {
            if (out_err) *out_err = findErr ?: @"Unable to locate SCDisplay";
            return NULL;
        }

        double dispW = display.frame.size.width > 1.0 ? display.frame.size.width : (double)display.width;
        double dispH = display.frame.size.height > 1.0 ? display.frame.size.height : (double)display.height;
        if (dispW < 1.0 || dispH < 1.0) {
            if (out_err) *out_err = @"Invalid SCDisplay dimensions";
            return NULL;
        }

        // Exclude HeyMoss's own floating windows (Orb, ambient stage, action overlay) so
        // screenshots, backdrop sampling, and post-action visual diffs stay 100% clean.
        SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:display
                                                          excludingWindows:(selfWins ?: @[])];
        SCStreamConfiguration *cfg = [[SCStreamConfiguration alloc] init];
        cfg.showsCursor = NO;
        cfg.capturesAudio = NO;
        cfg.scalesToFit = YES;

        size_t safeW = target_w < 2 ? 2 : target_w;
        size_t safeH = target_h < 2 ? 2 : target_h;
        // Align downward to even pixel counts for GPU scaler stability without exceeding max_dimension_px
        if (safeW > 2 && (safeW & 1)) safeW -= 1;
        if (safeH > 2 && (safeH & 1)) safeH -= 1;
        cfg.width = safeW;
        cfg.height = safeH;

        if (!is_full_display) {
            double rx = fmax(0.0, fmin(dispW - 2.0, src_nx * dispW));
            double ry = fmax(0.0, fmin(dispH - 2.0, src_ny * dispH));
            double rw = fmax(2.0, fmin(dispW - rx, src_nw * dispW));
            double rh = fmax(2.0, fmin(dispH - ry, src_nh * dispH));
            cfg.sourceRect = CGRectMake(rx, ry, rw, rh);
        }

        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        __block os_unfair_lock stateLock = OS_UNFAIR_LOCK_INIT;
        __block BOOL timedOut = NO;
        __block CGImageRef captured = NULL;
        __block NSError *capErr = nil;

        [SCScreenshotManager captureImageWithFilter:filter
                                      configuration:cfg
                                  completionHandler:^(CGImageRef sampleImage, NSError *error) {
            os_unfair_lock_lock(&stateLock);
            if (!timedOut) {
                if (error) {
                    capErr = error;
                } else if (sampleImage) {
                    captured = CGImageRetain(sampleImage);
                }
            }
            os_unfair_lock_unlock(&stateLock);
            dispatch_semaphore_signal(sem);
        }];

        dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2.0 * NSEC_PER_SEC));
        if (dispatch_semaphore_wait(sem, timeout) != 0) {
            os_unfair_lock_lock(&stateLock);
            timedOut = YES;
            CGImageRef lateImage = captured;
            captured = NULL;
            os_unfair_lock_unlock(&stateLock);
            if (lateImage) {
                CGImageRelease(lateImage);
            }
            if (out_err) *out_err = @"SCScreenshotManager capture timed out";
            return NULL;
        }
        os_unfair_lock_lock(&stateLock);
        CGImageRef resultImage = captured;
        captured = NULL;
        NSError *resultErr = capErr;
        os_unfair_lock_unlock(&stateLock);
        if (resultImage) {
            return resultImage;
        }
        // Invalidate cache and retry once in case a cached SCDisplay went stale
        heymoss_invalidate_display_cache();
        if (attempt == 1 && out_err) {
            *out_err = resultErr.localizedDescription ?: @"SCScreenshotManager returned empty image";
        }
    }
    return NULL;
}

#endif

/**
 * Non-blocking asynchronous warmup of the ScreenCaptureKit XPC connection and display
 * list cache during desktop startup (only runs when Screen Recording is already granted
 * so it never triggers an unexpected OS permission dialog).
 */
void heymoss_macos_capture_warmup(void) {
    @autoreleasepool {
#if defined(__MAC_OS_X_VERSION_MAX_ALLOWED) && __MAC_OS_X_VERSION_MAX_ALLOWED >= 140000
        if (@available(macOS 14.0, *)) {
            if (!CGPreflightScreenCaptureAccess()) {
                return;
            }
            [SCShareableContent getShareableContentExcludingDesktopWindows:NO
                                                       onScreenWindowsOnly:YES
                                                         completionHandler:^(SCShareableContent *content, NSError *error) {
                if (!error && content && content.displays.count > 0) {
                    NSArray<SCDisplay *> *copy = [content.displays copy];
                    NSArray<SCWindow *> *mine = heymoss_collect_self_windows(content);
                    dispatch_async(heymoss_cap_cache_queue(), ^{
                        g_cached_displays = copy;
                        g_cached_self_windows = mine;
                        g_cached_displays_at = CFAbsoluteTimeGetCurrent();
                    });
                }
            }];
        }
#endif
    }
}

/**
 * Captures a macOS display (or normalized sub-region [0,1]) directly in memory via
 * ScreenCaptureKit (`SCScreenshotManager`) and encodes it to JPEG via ImageIO.
 * Zero child processes, zero temp files. Returns 0 on success; non-zero tells Rust
 * to fall back gracefully to `screencapture + sips`.
 */
int32_t heymoss_macos_capture_display_jpeg(
    uint32_t cg_display_id,
    double src_nx,
    double src_ny,
    double src_nw,
    double src_nh,
    uint32_t max_dimension_px,
    float jpeg_quality,
    uint8_t **out_bytes,
    size_t *out_len,
    uint32_t *out_width,
    uint32_t *out_height,
    char **out_error
) {
    if (out_bytes) *out_bytes = NULL;
    if (out_len) *out_len = 0;
    if (out_width) *out_width = 0;
    if (out_height) *out_height = 0;
    if (out_error) *out_error = NULL;

    @autoreleasepool {
#if defined(__MAC_OS_X_VERSION_MAX_ALLOWED) && __MAC_OS_X_VERSION_MAX_ALLOWED >= 140000
        if (@available(macOS 14.0, *)) {
            if ([NSThread isMainThread]) {
                if (out_error) *out_error = heymoss_cap_strdup(@"ScreenCaptureKit bridge must not block main thread");
                return -2;
            }

            double nx = fmax(0.0, fmin(0.99, src_nx));
            double ny = fmax(0.0, fmin(0.99, src_ny));
            double nw = fmax(0.01, fmin(1.0 - nx, src_nw));
            double nh = fmax(0.01, fmin(1.0 - ny, src_nh));
            BOOL is_full = (nx <= 0.0005 && ny <= 0.0005 && nw >= 0.999 && nh >= 0.999);

            CGDirectDisplayID eff_id = cg_display_id != 0 ? (CGDirectDisplayID)cg_display_id : CGMainDisplayID();
            CGRect cgBounds = CGDisplayBounds(eff_id);
            double dispW = cgBounds.size.width > 1.0 ? cgBounds.size.width : 1440.0;
            double dispH = cgBounds.size.height > 1.0 ? cgBounds.size.height : 900.0;
            double scale = heymoss_display_scale_factor(eff_id);

            double srcPixelW = dispW * nw * scale;
            double srcPixelH = dispH * nh * scale;
            double maxDim = (double)(max_dimension_px < 64 ? 64 : (max_dimension_px > 2560 ? 2560 : max_dimension_px));
            double longest = fmax(srcPixelW, srcPixelH);
            double ratio = (longest > maxDim && longest > 1.0) ? (maxDim / longest) : 1.0;

            size_t outW = (size_t)llround(fmax(2.0, srcPixelW * ratio));
            size_t outH = (size_t)llround(fmax(2.0, srcPixelH * ratio));

            NSString *capErr = nil;
            CGImageRef image = heymoss_capture_sc_cgimage(
                eff_id,
                nx,
                ny,
                nw,
                nh,
                outW,
                outH,
                is_full,
                &capErr
            );
            if (!image) {
                if (out_error) *out_error = heymoss_cap_strdup(capErr ?: @"ScreenCaptureKit capture failed");
                return -1;
            }

            uint32_t actualW = (uint32_t)CGImageGetWidth(image);
            uint32_t actualH = (uint32_t)CGImageGetHeight(image);

            NSMutableData *jpegData = [NSMutableData data];
            CGImageDestinationRef dest = CGImageDestinationCreateWithData(
                (__bridge CFMutableDataRef)jpegData,
                (__bridge CFStringRef)UTTypeJPEG.identifier,
                1,
                NULL
            );
            if (!dest) {
                CGImageRelease(image);
                if (out_error) *out_error = heymoss_cap_strdup(@"Failed creating ImageIO JPEG destination");
                return -1;
            }

            float q = jpeg_quality;
            if (q < 0.25f) q = 0.25f;
            if (q > 0.95f) q = 0.95f;
            NSDictionary *opts = @{
                (__bridge NSString *)kCGImageDestinationLossyCompressionQuality: @(q),
            };
            CGImageDestinationAddImage(dest, image, (__bridge CFDictionaryRef)opts);
            bool finalized = CGImageDestinationFinalize(dest);
            CFRelease(dest);
            CGImageRelease(image);

            if (!finalized || jpegData.length == 0) {
                if (out_error) *out_error = heymoss_cap_strdup(@"ImageIO JPEG encode failed");
                return -1;
            }

            uint8_t *buf = (uint8_t *)malloc(jpegData.length);
            if (!buf) {
                if (out_error) *out_error = heymoss_cap_strdup(@"Out of memory allocating JPEG buffer");
                return -1;
            }
            memcpy(buf, jpegData.bytes, jpegData.length);

            if (out_bytes) *out_bytes = buf;
            else free(buf);
            if (out_len) *out_len = jpegData.length;
            if (out_width) *out_width = actualW;
            if (out_height) *out_height = actualH;
            return 0;
        }
#endif
        if (out_error) *out_error = heymoss_cap_strdup(@"SCScreenshotManager requires macOS 14.0+");
        return -3;
    }
}

/**
 * Captures a tiny downsampled RGB24 pixel buffer (`out_w * out_h * 3` bytes) from a
 * normalized sub-region of the target display via ScreenCaptureKit. Used for:
 * - Post-action local visual diff verification (~15-30ms, zero temp files, zero JPEG)
 * - Adaptive stage backdrop luminance sampling
 */
int32_t heymoss_macos_capture_patch_rgb(
    uint32_t cg_display_id,
    double src_nx,
    double src_ny,
    double src_nw,
    double src_nh,
    uint32_t out_w,
    uint32_t out_h,
    uint8_t **out_rgb,
    size_t *out_len,
    char **out_error
) {
    if (out_rgb) *out_rgb = NULL;
    if (out_len) *out_len = 0;
    if (out_error) *out_error = NULL;

    @autoreleasepool {
#if defined(__MAC_OS_X_VERSION_MAX_ALLOWED) && __MAC_OS_X_VERSION_MAX_ALLOWED >= 140000
        if (@available(macOS 14.0, *)) {
            if ([NSThread isMainThread]) {
                if (out_error) *out_error = heymoss_cap_strdup(@"ScreenCaptureKit patch capture must not block main thread");
                return -2;
            }

            uint32_t w = out_w < 4 ? 4 : (out_w > 128 ? 128 : out_w);
            uint32_t h = out_h < 4 ? 4 : (out_h > 128 ? 128 : out_h);
            double nx = fmax(0.0, fmin(0.995, src_nx));
            double ny = fmax(0.0, fmin(0.995, src_ny));
            double nw = fmax(0.005, fmin(1.0 - nx, src_nw));
            double nh = fmax(0.005, fmin(1.0 - ny, src_nh));
            BOOL is_full = (nx <= 0.0005 && ny <= 0.0005 && nw >= 0.999 && nh >= 0.999);

            CGDirectDisplayID eff_id = cg_display_id != 0 ? (CGDirectDisplayID)cg_display_id : CGMainDisplayID();
            NSString *capErr = nil;
            CGImageRef image = heymoss_capture_sc_cgimage(
                eff_id,
                nx,
                ny,
                nw,
                nh,
                w,
                h,
                is_full,
                &capErr
            );
            if (!image) {
                if (out_error) *out_error = heymoss_cap_strdup(capErr ?: @"ScreenCaptureKit patch capture failed");
                return -1;
            }

            size_t rgbaBytes = (size_t)w * (size_t)h * 4;
            uint8_t *rgba = (uint8_t *)calloc(1, rgbaBytes);
            if (!rgba) {
                CGImageRelease(image);
                if (out_error) *out_error = heymoss_cap_strdup(@"Out of memory allocating RGBA patch");
                return -1;
            }

            CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
            CGContextRef ctx = CGBitmapContextCreate(
                rgba,
                w,
                h,
                8,
                (size_t)w * 4,
                cs,
                kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big
            );
            CGColorSpaceRelease(cs);
            if (!ctx) {
                free(rgba);
                CGImageRelease(image);
                if (out_error) *out_error = heymoss_cap_strdup(@"Failed creating CGBitmapContext for patch");
                return -1;
            }
            CGContextSetInterpolationQuality(ctx, kCGInterpolationLow);
            CGContextDrawImage(ctx, CGRectMake(0, 0, w, h), image);
            CGContextRelease(ctx);
            CGImageRelease(image);

            size_t pixelCount = (size_t)w * (size_t)h;
            size_t rgbLen = pixelCount * 3;
            uint8_t *rgb = (uint8_t *)malloc(rgbLen);
            if (!rgb) {
                free(rgba);
                if (out_error) *out_error = heymoss_cap_strdup(@"Out of memory allocating RGB patch");
                return -1;
            }
            for (size_t i = 0; i < pixelCount; i++) {
                rgb[i * 3] = rgba[i * 4];
                rgb[i * 3 + 1] = rgba[i * 4 + 1];
                rgb[i * 3 + 2] = rgba[i * 4 + 2];
            }
            free(rgba);

            if (out_rgb) *out_rgb = rgb;
            else free(rgb);
            if (out_len) *out_len = rgbLen;
            return 0;
        }
#endif
        if (out_error) *out_error = heymoss_cap_strdup(@"SCScreenshotManager requires macOS 14.0+");
        return -3;
    }
}
