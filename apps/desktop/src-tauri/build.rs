use std::path::PathBuf;
use std::process::Command;

fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "macos" {
        let manifest_dir =
            PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
        let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
        let speech_src = manifest_dir.join("src/platform/macos/speech_bridge.m");
        let speech_obj = out_dir.join("heymoss_macos_speech.o");
        let vision_src = manifest_dir.join("src/platform/macos/vision_bridge.m");
        let vision_obj = out_dir.join("heymoss_macos_vision.o");
        let audio_aec_src = manifest_dir.join("src/platform/macos/audio_aec_bridge.m");
        let audio_aec_obj = out_dir.join("heymoss_macos_audio_aec.o");
        let screen_cap_src = manifest_dir.join("src/platform/macos/screen_capture_bridge.m");
        let screen_cap_obj = out_dir.join("heymoss_macos_screen_capture.o");
        let speech_lib = out_dir.join("libheymoss_macos_speech.a");

        println!("cargo:rerun-if-changed={}", speech_src.display());
        println!("cargo:rerun-if-changed={}", vision_src.display());
        println!("cargo:rerun-if-changed={}", audio_aec_src.display());
        println!("cargo:rerun-if-changed={}", screen_cap_src.display());
        println!(
            "cargo:rerun-if-changed={}",
            manifest_dir.join("Info.plist").display()
        );

        let compile_objc = |src: &PathBuf, obj: &PathBuf| {
            let mut clang = Command::new("clang");
            if let Ok(target_arch) = std::env::var("CARGO_CFG_TARGET_ARCH") {
                let mac_arch = match target_arch.as_str() {
                    "aarch64" => Some("arm64"),
                    "x86_64" => Some("x86_64"),
                    _ => None,
                };
                if let Some(arch) = mac_arch {
                    clang.args(["-arch", arch]);
                }
            }
            let status = clang
                .arg("-c")
                .arg("-fobjc-arc")
                .arg("-O2")
                .arg(src)
                .arg("-o")
                .arg(obj)
                .status()
                .expect("Failed to invoke clang for macOS Objective-C bridge");
            assert!(
                status.success(),
                "clang failed compiling {} with status {status}",
                src.display()
            );
        };

        compile_objc(&speech_src, &speech_obj);
        compile_objc(&vision_src, &vision_obj);
        compile_objc(&audio_aec_src, &audio_aec_obj);
        compile_objc(&screen_cap_src, &screen_cap_obj);

        let ar_status = Command::new("ar")
            .args(["rcs"])
            .arg(&speech_lib)
            .arg(&speech_obj)
            .arg(&vision_obj)
            .arg(&audio_aec_obj)
            .arg(&screen_cap_obj)
            .status()
            .expect("Failed to archive libheymoss_macos_speech.a");
        assert!(
            ar_status.success(),
            "ar failed creating libheymoss_macos_speech.a with status {ar_status}"
        );

        println!("cargo:rustc-link-search=native={}", out_dir.display());
        println!("cargo:rustc-link-lib=static=heymoss_macos_speech");
        println!("cargo:rustc-link-lib=framework=CoreFoundation");
        println!("cargo:rustc-link-lib=framework=CoreGraphics");
        println!("cargo:rustc-link-lib=framework=ApplicationServices");
        println!("cargo:rustc-link-lib=framework=AVFoundation");
        println!("cargo:rustc-link-lib=framework=AudioToolbox");
        println!("cargo:rustc-link-lib=framework=CoreAudio");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=Speech");
        println!("cargo:rustc-link-lib=framework=Vision");
        println!("cargo:rustc-link-lib=framework=ScreenCaptureKit");
        println!("cargo:rustc-link-lib=framework=ImageIO");
        println!("cargo:rustc-link-lib=framework=UniformTypeIdentifiers");
        println!("cargo:rustc-link-lib=dylib=objc");

        // Embed Info.plist directly into the debug/dev binary so macOS TCC reads
        // NSMicrophoneUsageDescription & NSSpeechRecognitionUsageDescription cleanly
        // even when running via `pnpm tauri dev` outside an `.app` bundle.
        let profile = std::env::var("PROFILE").unwrap_or_default();
        if profile == "debug" {
            let info_plist = manifest_dir.join("Info.plist");
            if info_plist.exists() {
                println!(
                    "cargo:rustc-link-arg-bin=heymoss-desktop=-Wl,-sectcreate,__TEXT,__info_plist,{}",
                    info_plist.display()
                );
            }
        }
    } else if target_os == "windows" {
        println!("cargo:rustc-link-lib=user32");
        println!("cargo:rustc-link-lib=crypt32");
        println!("cargo:rustc-link-lib=kernel32");
        println!("cargo:rustc-link-lib=shcore");
        println!("cargo:rustc-link-lib=ole32");
    }
    tauri_build::build()
}
