use std::ffi::c_void;

use super::super::traits::{PlatformError, PlatformResult, SecretProtectionProvider};
use super::{native_win32, WindowsPlatform};

pub(super) const WIN_VAULT_MAGIC: &[u8; 8] = b"HMSV1W\0\0";

const LEGACY_WIN_VAULT_MAGIC: &[u8; 8] = b"MGRV1W\0\0";

const WIN_VAULT_ENTROPY: &[u8] = b"ai.heymoss.desktop.vault.v1";

const LEGACY_WIN_VAULT_ENTROPY: &[u8] = b"ai.mingor.desktop.vault.v1";

struct DpapiBlobGuard(native_win32::DataBlob);

impl Drop for DpapiBlobGuard {
    fn drop(&mut self) {
        if !self.0.pb_data.is_null() {
            unsafe {
                native_win32::LocalFree(self.0.pb_data.cast::<c_void>());
            }
            self.0.pb_data = std::ptr::null_mut();
        }
    }
}

impl SecretProtectionProvider for WindowsPlatform {
    fn protect_secret_bytes(&self, plaintext: &[u8]) -> PlatformResult<Vec<u8>> {
        let len_u32 = u32::try_from(plaintext.len()).map_err(|_| {
            PlatformError::Internal("secret payload exceeds DPAPI size limit".into())
        })?;
        let mut input_buf = plaintext.to_vec();
        let mut entropy_buf = WIN_VAULT_ENTROPY.to_vec();

        let in_blob = native_win32::DataBlob {
            cb_data: len_u32,
            pb_data: if input_buf.is_empty() {
                std::ptr::null_mut()
            } else {
                input_buf.as_mut_ptr()
            },
        };
        let entropy_blob = native_win32::DataBlob {
            cb_data: entropy_buf.len() as u32,
            pb_data: entropy_buf.as_mut_ptr(),
        };
        let mut out_guard = DpapiBlobGuard(native_win32::DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        });

        let ok = unsafe {
            native_win32::CryptProtectData(
                &in_blob,
                std::ptr::null(),
                &entropy_blob,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                native_win32::CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_guard.0,
            )
        };
        if ok == 0 || out_guard.0.pb_data.is_null() || out_guard.0.cb_data == 0 {
            return Err(PlatformError::Internal(
                "Windows DPAPI CryptProtectData failed".into(),
            ));
        }

        let protected = unsafe {
            std::slice::from_raw_parts(out_guard.0.pb_data, out_guard.0.cb_data as usize)
        };
        let mut out = Vec::with_capacity(WIN_VAULT_MAGIC.len() + protected.len());
        out.extend_from_slice(WIN_VAULT_MAGIC);
        out.extend_from_slice(protected);
        Ok(out)
    }

    fn unprotect_secret_bytes(&self, ciphertext: &[u8]) -> PlatformResult<Vec<u8>> {
        if ciphertext.len() <= WIN_VAULT_MAGIC.len() {
            return Err(PlatformError::Internal(
                "invalid or corrupted Windows DPAPI vault blob".into(),
            ));
        }
        let magic = &ciphertext[..8];
        let mut entropy_buf = if magic == WIN_VAULT_MAGIC {
            WIN_VAULT_ENTROPY.to_vec()
        } else if magic == LEGACY_WIN_VAULT_MAGIC {
            LEGACY_WIN_VAULT_ENTROPY.to_vec()
        } else {
            return Err(PlatformError::Internal(
                "invalid or corrupted Windows DPAPI vault blob".into(),
            ));
        };
        let mut raw_cipher = ciphertext[8..].to_vec();
        let len_u32 = u32::try_from(raw_cipher.len())
            .map_err(|_| PlatformError::Internal("ciphertext exceeds DPAPI limit".into()))?;

        let in_blob = native_win32::DataBlob {
            cb_data: len_u32,
            pb_data: raw_cipher.as_mut_ptr(),
        };
        let entropy_blob = native_win32::DataBlob {
            cb_data: entropy_buf.len() as u32,
            pb_data: entropy_buf.as_mut_ptr(),
        };
        let mut out_guard = DpapiBlobGuard(native_win32::DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        });

        let ok = unsafe {
            native_win32::CryptUnprotectData(
                &in_blob,
                std::ptr::null_mut(),
                &entropy_blob,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                native_win32::CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_guard.0,
            )
        };
        if ok == 0 || (out_guard.0.cb_data > 0 && out_guard.0.pb_data.is_null()) {
            return Err(PlatformError::Internal(
                "Windows DPAPI CryptUnprotectData failed".into(),
            ));
        }

        if out_guard.0.cb_data == 0 {
            return Ok(Vec::new());
        }

        let plain = unsafe {
            std::slice::from_raw_parts(out_guard.0.pb_data, out_guard.0.cb_data as usize)
        };
        Ok(plain.to_vec())
    }

    fn harden_secret_file_permissions(&self, _path: &std::path::Path) -> PlatformResult<()> {
        // `%APPDATA%` is protected by Windows user-profile NTFS ACLs and DPAPI binds
        // decryption strictly to the active Windows user account's kernel credentials.
        Ok(())
    }
}
