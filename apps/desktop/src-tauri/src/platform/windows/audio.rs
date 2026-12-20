use std::ffi::c_void;
use std::ptr;

use super::WindowsPlatform;
use crate::platform::traits::AudioCaptureProvider;

#[repr(C)]
#[derive(Clone, Copy)]
struct Guid {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

// CLSID_MMDeviceEnumerator = {BCDE0395-E52F-467C-8E3D-C4579291692E}
const CLSID_MM_DEVICE_ENUMERATOR: Guid = Guid {
    data1: 0xBCDE_0395,
    data2: 0xE52F,
    data3: 0x467C,
    data4: [0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E],
};

// IID_IMMDeviceEnumerator = {A95664D2-9614-4F35-A746-DE8DB63617E6}
const IID_IMM_DEVICE_ENUMERATOR: Guid = Guid {
    data1: 0xA956_64D2,
    data2: 0x9614,
    data3: 0x4F35,
    data4: [0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6],
};

// IID_IAudioMeterInformation = {C02216F6-8C67-4B5B-9D00-D008E73E0064}
const IID_IAUDIO_METER_INFORMATION: Guid = Guid {
    data1: 0xC022_16F6,
    data2: 0x8C67,
    data3: 0x4B5B,
    data4: [0x9D, 0x00, 0xD0, 0x08, 0xE7, 0x3E, 0x00, 0x64],
};

const COINIT_MULTITHREADED: u32 = 0x0;
const CLSCTX_ALL: u32 = 0x17;
const E_RENDER: u32 = 0;
const E_CONSOLE: u32 = 0;

extern "system" {
    fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
    fn CoUninitialize();
    fn CoCreateInstance(
        rclsid: *const Guid,
        p_unk_outer: *mut c_void,
        dw_cls_context: u32,
        riid: *const Guid,
        ppv: *mut *mut c_void,
    ) -> i32;
}

unsafe fn com_release(obj: *mut c_void) {
    if obj.is_null() {
        return;
    }
    let vtbl = *(obj as *const *const *const c_void);
    let release_fn: extern "system" fn(*mut c_void) -> u32 = std::mem::transmute(*vtbl.add(2));
    let _ = release_fn(obj);
}

/// Zero-permission WASAPI peak-meter probe for the default Windows playback device.
/// Returns `true` when system output peak amplitude exceeds the audible floor (`> 0.002`).
fn query_windows_render_peak_playing() -> bool {
    unsafe {
        let hr_init = CoInitializeEx(ptr::null_mut(), COINIT_MULTITHREADED);
        let should_uninit = hr_init >= 0; // S_OK (0) or S_FALSE (1)

        let result = (|| -> bool {
            let mut enumerator: *mut c_void = ptr::null_mut();
            let hr = CoCreateInstance(
                &CLSID_MM_DEVICE_ENUMERATOR,
                ptr::null_mut(),
                CLSCTX_ALL,
                &IID_IMM_DEVICE_ENUMERATOR,
                &mut enumerator,
            );
            if hr < 0 || enumerator.is_null() {
                return false;
            }

            // IMMDeviceEnumerator::GetDefaultAudioEndpoint is vtable slot 4
            let mut device: *mut c_void = ptr::null_mut();
            let enum_vtbl = *(enumerator as *const *const *const c_void);
            let get_default_endpoint: extern "system" fn(
                *mut c_void,
                u32,
                u32,
                *mut *mut c_void,
            ) -> i32 = std::mem::transmute(*enum_vtbl.add(4));
            let hr_dev = get_default_endpoint(enumerator, E_RENDER, E_CONSOLE, &mut device);
            com_release(enumerator);
            if hr_dev < 0 || device.is_null() {
                return false;
            }

            // IMMDevice::Activate is vtable slot 3
            let mut meter: *mut c_void = ptr::null_mut();
            let dev_vtbl = *(device as *const *const *const c_void);
            let activate_fn: extern "system" fn(
                *mut c_void,
                *const Guid,
                u32,
                *mut c_void,
                *mut *mut c_void,
            ) -> i32 = std::mem::transmute(*dev_vtbl.add(3));
            let hr_act = activate_fn(
                device,
                &IID_IAUDIO_METER_INFORMATION,
                CLSCTX_ALL,
                ptr::null_mut(),
                &mut meter,
            );
            com_release(device);
            if hr_act < 0 || meter.is_null() {
                return false;
            }

            // IAudioMeterInformation::GetPeakValue is vtable slot 3
            let mut peak: f32 = 0.0;
            let meter_vtbl = *(meter as *const *const *const c_void);
            let get_peak_fn: extern "system" fn(*mut c_void, *mut f32) -> i32 =
                std::mem::transmute(*meter_vtbl.add(3));
            let hr_peak = get_peak_fn(meter, &mut peak);
            com_release(meter);

            hr_peak >= 0 && peak.is_finite() && peak > 0.0025
        })();

        if should_uninit {
            CoUninitialize();
        }
        result
    }
}

impl AudioCaptureProvider for WindowsPlatform {
    fn is_system_audio_playing(&self) -> bool {
        query_windows_render_peak_playing()
    }
}
