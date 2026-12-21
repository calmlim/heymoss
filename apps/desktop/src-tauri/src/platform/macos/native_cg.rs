use std::ffi::{c_char, c_void};

pub const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
pub const K_CF_NUMBER_SINT32_TYPE: isize = 3;
pub const K_CF_NUMBER_SINT64_TYPE: isize = 4;
pub const K_CF_NUMBER_FLOAT64_TYPE: isize = 6;
pub const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: u32 = 1 << 0;
pub const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;

pub const K_CG_HID_EVENT_TAP: u32 = 0;
pub const K_CG_EVENT_SOURCE_STATE_PRIVATE: i32 = -1;
pub const K_CG_EVENT_LEFT_MOUSE_DOWN: u32 = 1;
pub const K_CG_EVENT_LEFT_MOUSE_UP: u32 = 2;
pub const K_CG_EVENT_RIGHT_MOUSE_DOWN: u32 = 3;
pub const K_CG_EVENT_RIGHT_MOUSE_UP: u32 = 4;
pub const K_CG_EVENT_MOUSE_MOVED: u32 = 5;
pub const K_CG_EVENT_LEFT_MOUSE_DRAGGED: u32 = 6;
pub const K_CG_EVENT_RIGHT_MOUSE_DRAGGED: u32 = 7;
pub const K_CG_EVENT_OTHER_MOUSE_DOWN: u32 = 25;
pub const K_CG_EVENT_OTHER_MOUSE_UP: u32 = 26;
pub const K_CG_EVENT_OTHER_MOUSE_DRAGGED: u32 = 27;

pub const K_CG_MOUSE_BUTTON_LEFT: u32 = 0;
pub const K_CG_MOUSE_BUTTON_RIGHT: u32 = 1;
pub const K_CG_MOUSE_BUTTON_CENTER: u32 = 2;
pub const K_CG_MOUSE_EVENT_CLICK_STATE: u32 = 1;
pub const K_CG_SCROLL_EVENT_UNIT_PIXEL: u32 = 0;

pub const K_CG_EVENT_FLAG_MASK_SHIFT: u64 = 0x0002_0000;
pub const K_CG_EVENT_FLAG_MASK_CONTROL: u64 = 0x0004_0000;
pub const K_CG_EVENT_FLAG_MASK_ALTERNATE: u64 = 0x0008_0000;
pub const K_CG_EVENT_FLAG_MASK_COMMAND: u64 = 0x0010_0000;

pub const K_AX_ERROR_SUCCESS: i32 = 0;
pub const K_AX_VALUE_TYPE_CGPOINT: i32 = 1;
pub const K_AX_VALUE_TYPE_CGSIZE: i32 = 2;

#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct CGPoint {
    pub x: f64,
    pub y: f64,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct CGSize {
    pub width: f64,
    pub height: f64,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct CGRect {
    pub origin: CGPoint,
    pub size: CGSize,
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    pub fn CFArrayGetCount(the_array: *const c_void) -> isize;
    pub fn CFArrayGetValueAtIndex(the_array: *const c_void, idx: isize) -> *const c_void;
    pub fn CFDictionaryGetValue(the_dict: *const c_void, key: *const c_void) -> *const c_void;
    pub fn CFStringCreateWithBytes(
        alloc: *const c_void,
        bytes: *const u8,
        num_bytes: isize,
        encoding: u32,
        is_external_representation: u8,
    ) -> *const c_void;
    pub fn CFStringGetLength(the_string: *const c_void) -> isize;
    pub fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
    pub fn CFStringGetCString(
        the_string: *const c_void,
        buffer: *mut c_char,
        buffer_size: isize,
        encoding: u32,
    ) -> u8;
    pub fn CFNumberGetValue(number: *const c_void, the_type: isize, value_ptr: *mut c_void) -> u8;
    pub fn CFGetTypeID(cf: *const c_void) -> usize;
    pub fn CFStringGetTypeID() -> usize;
    pub fn CFArrayGetTypeID() -> usize;
    pub fn CFURLGetTypeID() -> usize;
    pub fn CFURLGetString(an_url: *const c_void) -> *const c_void;
    pub fn CFDictionaryCreate(
        allocator: *const c_void,
        keys: *const *const c_void,
        values: *const *const c_void,
        num_values: isize,
        key_callbacks: *const c_void,
        value_callbacks: *const c_void,
    ) -> *const c_void;
    pub static kCFTypeDictionaryKeyCallBacks: c_void;
    pub static kCFTypeDictionaryValueCallBacks: c_void;
    pub static kCFBooleanTrue: *const c_void;
    pub static kCFBooleanFalse: *const c_void;
    pub fn CFRetain(cf: *const c_void) -> *const c_void;
    pub fn CFRelease(cf: *const c_void);
    pub fn CFAbsoluteTimeGetCurrent() -> f64;
    pub fn CFTimeZoneCopySystem() -> *const c_void;
    pub fn CFTimeZoneGetSecondsFromGMT(tz: *const c_void, at: f64) -> f64;
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    pub fn CGPreflightScreenCaptureAccess() -> bool;
    pub fn CGRequestScreenCaptureAccess() -> bool;
    pub fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> *const c_void;
    pub fn CGMainDisplayID() -> u32;
    pub fn CGGetActiveDisplayList(
        max_displays: u32,
        active_displays: *mut u32,
        display_count: *mut u32,
    ) -> i32;
    pub fn CGDisplayBounds(display: u32) -> CGRect;
    pub fn CGEventSourceCreate(state_id: i32) -> *const c_void;
    pub fn CGEventCreate(source: *const c_void) -> *const c_void;
    pub fn CGEventGetLocation(event: *const c_void) -> CGPoint;
    pub fn CGEventCreateMouseEvent(
        source: *const c_void,
        mouse_type: u32,
        mouse_cursor_position: CGPoint,
        mouse_button: u32,
    ) -> *const c_void;
    pub fn CGEventCreateKeyboardEvent(
        source: *const c_void,
        virtual_key: u16,
        key_down: bool,
    ) -> *const c_void;
    pub fn CGEventKeyboardSetUnicodeString(
        event: *const c_void,
        string_length: usize,
        unicode_string: *const u16,
    );
    pub fn CGEventSetFlags(event: *const c_void, flags: u64);
    pub fn CGEventSetIntegerValueField(event: *const c_void, field: u32, value: i64);
    pub fn CGEventCreateScrollWheelEvent(
        source: *const c_void,
        units: u32,
        wheel_count: u32,
        wheel1: i32,
        ...
    ) -> *const c_void;
    pub fn CGEventPost(tap: u32, event: *const c_void);
}

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    pub fn AXIsProcessTrusted() -> bool;
    pub fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
    pub static kAXTrustedCheckOptionPrompt: *const c_void;
    pub fn AXUIElementCreateApplication(pid: i32) -> *const c_void;
    pub fn AXUIElementCopyAttributeValue(
        element: *const c_void,
        attribute: *const c_void,
        value: *mut *const c_void,
    ) -> i32;
    pub fn AXUIElementSetAttributeValue(
        element: *const c_void,
        attribute: *const c_void,
        value: *const c_void,
    ) -> i32;
    pub fn AXValueCreate(the_type: i32, value_ptr: *const c_void) -> *const c_void;
    pub fn AXValueGetValue(value: *const c_void, the_type: i32, value_ptr: *mut c_void) -> bool;
    pub fn AXUIElementGetTypeID() -> usize;
    pub fn AXValueGetTypeID() -> usize;
}

#[link(name = "AVFoundation", kind = "framework")]
extern "C" {}

#[link(name = "objc", kind = "dylib")]
extern "C" {
    fn objc_getClass(name: *const c_char) -> *const c_void;
    fn sel_registerName(name: *const c_char) -> *const c_void;
    fn objc_msgSend();
}

pub fn has_microphone_permission() -> bool {
    // Query AVFoundation `[AVCaptureDevice authorizationStatusForMediaType:@"soun"]`
    // (3 == AVAuthorizationStatusAuthorized). CFString is toll-free bridged to NSString.
    let Some(media_type) = cf_str("soun") else {
        return false;
    };
    unsafe {
        let cls = objc_getClass(c"AVCaptureDevice".as_ptr());
        if cls.is_null() {
            return true;
        }
        let sel = sel_registerName(c"authorizationStatusForMediaType:".as_ptr());
        if sel.is_null() {
            return true;
        }
        let send: unsafe extern "C" fn(*const c_void, *const c_void, *const c_void) -> isize =
            std::mem::transmute(objc_msgSend as *const ());
        let status = send(cls, sel, media_type.as_ptr());
        status == 3
    }
}

pub fn request_screen_capture_registration() {
    unsafe {
        let _ = CGRequestScreenCaptureAccess();
    }
}

pub fn check_accessibility_with_options(prompt: bool) -> bool {
    unsafe {
        let keys = [kAXTrustedCheckOptionPrompt];
        let values = [if prompt {
            kCFBooleanTrue
        } else {
            kCFBooleanFalse
        }];
        let key_cbs = &raw const kCFTypeDictionaryKeyCallBacks;
        let val_cbs = &raw const kCFTypeDictionaryValueCallBacks;
        if let Some(opts) = OwnedCf::from_raw(CFDictionaryCreate(
            std::ptr::null(),
            keys.as_ptr(),
            values.as_ptr(),
            1,
            key_cbs,
            val_cbs,
        )) {
            AXIsProcessTrustedWithOptions(opts.as_ptr())
        } else {
            AXIsProcessTrusted()
        }
    }
}

pub fn request_accessibility_prompt() {
    let _ = check_accessibility_with_options(true);
}

pub struct OwnedCf(*const c_void);

impl OwnedCf {
    pub fn from_raw(ptr: *const c_void) -> Option<Self> {
        if ptr.is_null() {
            None
        } else {
            Some(Self(ptr))
        }
    }

    pub fn retain_borrowed(ptr: *const c_void) -> Option<Self> {
        if ptr.is_null() {
            None
        } else {
            unsafe { CFRetain(ptr) };
            Some(Self(ptr))
        }
    }

    pub fn as_ptr(&self) -> *const c_void {
        self.0
    }
}

impl Drop for OwnedCf {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) };
        }
    }
}

pub fn cf_str(s: &str) -> Option<OwnedCf> {
    let ptr = unsafe {
        CFStringCreateWithBytes(
            std::ptr::null(),
            s.as_ptr(),
            s.len() as isize,
            K_CF_STRING_ENCODING_UTF8,
            0,
        )
    };
    OwnedCf::from_raw(ptr)
}

pub fn cf_string_to_rust(ptr: *const c_void) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    unsafe {
        if CFGetTypeID(ptr) != CFStringGetTypeID() {
            return None;
        }
        let len = CFStringGetLength(ptr);
        if len <= 0 {
            return Some(String::new());
        }
        let max_size = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8) + 1;
        if max_size <= 1 || max_size > 65_536 {
            return None;
        }
        let mut buf = vec![0u8; max_size as usize];
        let ok = CFStringGetCString(
            ptr,
            buf.as_mut_ptr() as *mut c_char,
            max_size,
            K_CF_STRING_ENCODING_UTF8,
        );
        if ok == 0 {
            return None;
        }
        let nul_pos = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
        Some(String::from_utf8_lossy(&buf[..nul_pos]).into_owned())
    }
}

pub fn dict_get_i64(dict: *const c_void, key: &OwnedCf) -> Option<i64> {
    let val = unsafe { CFDictionaryGetValue(dict, key.as_ptr()) };
    if val.is_null() {
        return None;
    }
    let mut out: i64 = 0;
    let ok = unsafe {
        CFNumberGetValue(
            val,
            K_CF_NUMBER_SINT64_TYPE,
            (&mut out as *mut i64) as *mut c_void,
        )
    };
    if ok != 0 {
        return Some(out);
    }
    let mut out32: i32 = 0;
    let ok32 = unsafe {
        CFNumberGetValue(
            val,
            K_CF_NUMBER_SINT32_TYPE,
            (&mut out32 as *mut i32) as *mut c_void,
        )
    };
    if ok32 != 0 {
        Some(i64::from(out32))
    } else {
        None
    }
}

pub fn dict_get_f64(dict: *const c_void, key: &OwnedCf) -> Option<f64> {
    let val = unsafe { CFDictionaryGetValue(dict, key.as_ptr()) };
    if val.is_null() {
        return None;
    }
    let mut out: f64 = 0.0;
    let ok = unsafe {
        CFNumberGetValue(
            val,
            K_CF_NUMBER_FLOAT64_TYPE,
            (&mut out as *mut f64) as *mut c_void,
        )
    };
    if ok != 0 {
        Some(out)
    } else {
        None
    }
}

pub fn dict_get_string(dict: *const c_void, key: &OwnedCf) -> Option<String> {
    let val = unsafe { CFDictionaryGetValue(dict, key.as_ptr()) };
    cf_string_to_rust(val)
}

pub fn has_screen_recording_permission() -> bool {
    unsafe { CGPreflightScreenCaptureAccess() }
}

pub fn has_accessibility_permission() -> bool {
    unsafe { AXIsProcessTrusted() }
}

pub fn main_display_bounds() -> CGRect {
    unsafe {
        let id = CGMainDisplayID();
        CGDisplayBounds(id)
    }
}

pub fn create_private_event_source() -> Option<OwnedCf> {
    OwnedCf::from_raw(unsafe { CGEventSourceCreate(K_CG_EVENT_SOURCE_STATE_PRIVATE) })
}

pub fn list_active_displays() -> Vec<(u32, usize, super::DisplayBoundsInfo)> {
    let main_id = unsafe { CGMainDisplayID() };
    let mut ids = [0u32; 16];
    let mut count: u32 = 0;
    let err = unsafe { CGGetActiveDisplayList(ids.len() as u32, ids.as_mut_ptr(), &mut count) };
    let valid_count = if err == 0 && count > 0 {
        (count as usize).min(ids.len())
    } else {
        0
    };
    if valid_count == 0 {
        let b = unsafe { CGDisplayBounds(main_id) };
        return vec![(
            main_id,
            1,
            super::DisplayBoundsInfo {
                display_id: "main".into(),
                origin_x: b.origin.x,
                origin_y: b.origin.y,
                width: b.size.width.max(1.0),
                height: b.size.height.max(1.0),
                is_main: true,
                scale_factor: 1.0,
                physical_bounds: None,
            },
        )];
    }
    let mut out = Vec::with_capacity(valid_count);
    for (idx, &cg_id) in ids[..valid_count].iter().enumerate() {
        let b = unsafe { CGDisplayBounds(cg_id) };
        let is_main = cg_id == main_id;
        out.push((
            cg_id,
            idx + 1,
            super::DisplayBoundsInfo {
                display_id: if is_main {
                    "main".into()
                } else {
                    format!("display:{cg_id}")
                },
                origin_x: b.origin.x,
                origin_y: b.origin.y,
                width: b.size.width.max(1.0),
                height: b.size.height.max(1.0),
                is_main,
                scale_factor: 1.0,
                physical_bounds: None,
            },
        ));
    }
    out
}

pub fn resolve_display_by_id(display_id: &str) -> (u32, usize, super::DisplayBoundsInfo) {
    let displays = list_active_displays();
    let trimmed = display_id.trim();
    if trimmed.is_empty() || trimmed == "main" {
        if let Some(m) = displays.iter().find(|(_, _, info)| info.is_main) {
            return m.clone();
        }
        return displays[0].clone();
    }
    if let Some(hit) = displays
        .iter()
        .find(|(cg_id, _, info)| info.display_id == trimmed || cg_id.to_string() == trimmed)
    {
        return hit.clone();
    }
    if let Some(raw_num) = trimmed.strip_prefix("display:") {
        if let Ok(parsed) = raw_num.parse::<u32>() {
            if let Some(hit) = displays.iter().find(|(cg_id, _, _)| *cg_id == parsed) {
                return hit.clone();
            }
        }
    }
    displays
        .iter()
        .find(|(_, _, info)| info.is_main)
        .cloned()
        .unwrap_or_else(|| displays[0].clone())
}

pub fn find_window_bounds_cg(pid: u32, app_name: &str) -> Option<CGRect> {
    let list = OwnedCf::from_raw(unsafe {
        CGWindowListCopyWindowInfo(
            K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
            0,
        )
    })?;
    let (Some(k_layer), Some(k_owner), Some(k_pid), Some(k_alpha), Some(k_bounds)) = (
        cf_str("kCGWindowLayer"),
        cf_str("kCGWindowOwnerName"),
        cf_str("kCGWindowOwnerPID"),
        cf_str("kCGWindowAlpha"),
        cf_str("kCGWindowBounds"),
    ) else {
        return None;
    };
    let (Some(k_x), Some(k_y), Some(k_width), Some(k_height)) =
        (cf_str("X"), cf_str("Y"), cf_str("Width"), cf_str("Height"))
    else {
        return None;
    };

    let target_lower = app_name.trim().to_lowercase();
    let target_canon = super::canonicalize_macos_app_name(app_name).to_lowercase();
    let count = unsafe { CFArrayGetCount(list.as_ptr()) };

    for idx in 0..count {
        let dict = unsafe { CFArrayGetValueAtIndex(list.as_ptr(), idx) };
        if dict.is_null() {
            continue;
        }
        if dict_get_i64(dict, &k_layer).unwrap_or(-1) != 0 {
            continue;
        }
        if dict_get_f64(dict, &k_alpha).unwrap_or(1.0) <= 0.01 {
            continue;
        }
        let bounds_dict = unsafe { CFDictionaryGetValue(dict, k_bounds.as_ptr()) };
        if bounds_dict.is_null() {
            continue;
        }
        let w = dict_get_f64(bounds_dict, &k_width).unwrap_or(0.0);
        let h = dict_get_f64(bounds_dict, &k_height).unwrap_or(0.0);
        if w < 80.0 || h < 50.0 {
            continue;
        }
        let win_pid = dict_get_i64(dict, &k_pid)
            .and_then(|v| u32::try_from(v).ok())
            .unwrap_or(0);
        let owner = dict_get_string(dict, &k_owner).unwrap_or_default();
        if super::is_heymoss_process(&owner, "", win_pid) || super::is_system_chrome_owner(&owner) {
            continue;
        }

        let pid_hit = pid > 0 && win_pid == pid;
        let owner_lower = owner.to_lowercase();
        let owner_canon = super::canonicalize_macos_app_name(&owner).to_lowercase();
        let name_hit = !target_lower.is_empty()
            && (owner_lower == target_lower
                || owner_lower == target_canon
                || owner_canon == target_lower
                || owner_canon == target_canon
                || owner_lower.contains(&target_lower)
                || owner_lower.contains(&target_canon)
                || owner_canon.contains(&target_canon)
                || target_lower.contains(&owner_lower));
        if pid_hit || name_hit {
            let x = dict_get_f64(bounds_dict, &k_x).unwrap_or(0.0);
            let y = dict_get_f64(bounds_dict, &k_y).unwrap_or(0.0);
            return Some(CGRect {
                origin: CGPoint { x, y },
                size: CGSize {
                    width: w,
                    height: h,
                },
            });
        }
    }
    None
}

pub fn ax_copy_attr(elem: *const c_void, attr_name: &str) -> Option<OwnedCf> {
    let key = cf_str(attr_name)?;
    let mut out: *const c_void = std::ptr::null();
    let err = unsafe { AXUIElementCopyAttributeValue(elem, key.as_ptr(), &mut out) };
    if err == K_AX_ERROR_SUCCESS {
        OwnedCf::from_raw(out)
    } else {
        None
    }
}

pub fn ax_get_string(elem: *const c_void, attr_name: &str) -> Option<String> {
    let val = ax_copy_attr(elem, attr_name)?;
    cf_string_to_rust(val.as_ptr())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn ax_get_url(elem: *const c_void, attr_name: &str) -> Option<String> {
    let val = ax_copy_attr(elem, attr_name)?;
    unsafe {
        let tid = CFGetTypeID(val.as_ptr());
        if tid == CFStringGetTypeID() {
            return cf_string_to_rust(val.as_ptr())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
        }
        if tid == CFURLGetTypeID() {
            let cf_s = CFURLGetString(val.as_ptr());
            return cf_string_to_rust(cf_s)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
        }
    }
    None
}

pub fn ax_get_point(elem: *const c_void, attr_name: &str) -> Option<CGPoint> {
    let val = ax_copy_attr(elem, attr_name)?;
    unsafe {
        if CFGetTypeID(val.as_ptr()) != AXValueGetTypeID() {
            return None;
        }
        let mut pt = CGPoint::default();
        if AXValueGetValue(
            val.as_ptr(),
            K_AX_VALUE_TYPE_CGPOINT,
            (&mut pt as *mut CGPoint) as *mut c_void,
        ) {
            Some(pt)
        } else {
            None
        }
    }
}

pub fn ax_set_point(elem: *const c_void, attr_name: &str, pt: CGPoint) -> bool {
    let Some(attr_cf) = cf_str(attr_name) else {
        return false;
    };
    let Some(val) = OwnedCf::from_raw(unsafe {
        AXValueCreate(
            K_AX_VALUE_TYPE_CGPOINT,
            (&pt as *const CGPoint) as *const c_void,
        )
    }) else {
        return false;
    };
    unsafe { AXUIElementSetAttributeValue(elem, attr_cf.as_ptr(), val.as_ptr()) == 0 }
}

pub fn ax_set_size(elem: *const c_void, attr_name: &str, sz: CGSize) -> bool {
    let Some(attr_cf) = cf_str(attr_name) else {
        return false;
    };
    let Some(val) = OwnedCf::from_raw(unsafe {
        AXValueCreate(
            K_AX_VALUE_TYPE_CGSIZE,
            (&sz as *const CGSize) as *const c_void,
        )
    }) else {
        return false;
    };
    unsafe { AXUIElementSetAttributeValue(elem, attr_cf.as_ptr(), val.as_ptr()) == 0 }
}

pub fn ax_get_size(elem: *const c_void, attr_name: &str) -> Option<CGSize> {
    let val = ax_copy_attr(elem, attr_name)?;
    unsafe {
        if CFGetTypeID(val.as_ptr()) != AXValueGetTypeID() {
            return None;
        }
        let mut sz = CGSize::default();
        if AXValueGetValue(
            val.as_ptr(),
            K_AX_VALUE_TYPE_CGSIZE,
            (&mut sz as *mut CGSize) as *mut c_void,
        ) {
            Some(sz)
        } else {
            None
        }
    }
}
