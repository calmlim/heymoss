use super::*;

#[cfg(target_os = "macos")]
const MACOS_VAULT_MAGIC: &[u8; 8] = b"HMSV1M\0\0";

#[cfg(target_os = "macos")]
const LEGACY_MACOS_VAULT_MAGIC: &[u8; 8] = b"MGRV1M\0\0";

#[cfg(target_os = "macos")]
static MACOS_HW_BINDING: OnceLock<String> = OnceLock::new();

#[cfg(target_os = "macos")]
fn macos_device_binding() -> &'static str {
    MACOS_HW_BINDING
        .get_or_init(|| {
            let uuid = Command::new("/usr/sbin/ioreg")
                .args(["-rd1", "-c", "IOPlatformExpertDevice"])
                .output()
                .ok()
                .and_then(|out| String::from_utf8(out.stdout).ok())
                .and_then(|txt| {
                    txt.lines().find_map(|line| {
                        if line.contains("IOPlatformUUID") {
                            line.split('"').nth(3).map(ToOwned::to_owned)
                        } else {
                            None
                        }
                    })
                })
                .unwrap_or_default();
            let user = std::env::var("USER").unwrap_or_default();
            let home = std::env::var("HOME").unwrap_or_default();
            format!("{uuid}|{user}|{home}")
        })
        .as_str()
}

#[cfg(target_os = "macos")]
fn load_or_create_macos_vault_seed() -> PlatformResult<[u8; 32]> {
    let base = dirs::config_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| PlatformError::Internal("unable to locate macOS config dir".into()))?;
    let dir = base.join("heymoss");
    fs::create_dir_all(&dir)
        .map_err(|e| PlatformError::Internal(format!("failed creating vault dir: {e}")))?;
    let seed_path = dir.join(".vault.key");

    if let Ok(raw) = fs::read(&seed_path) {
        if raw.len() == 32 {
            let mut seed = [0u8; 32];
            seed.copy_from_slice(&raw);
            let _ = fs::set_permissions(&seed_path, fs::Permissions::from_mode(0o600));
            return Ok(seed);
        }
    }

    let rng = SystemRandom::new();
    let mut seed = [0u8; 32];
    rng.fill(&mut seed)
        .map_err(|_| PlatformError::Internal("CSPRNG failed generating vault seed".into()))?;
    fs::write(&seed_path, seed)
        .map_err(|e| PlatformError::Internal(format!("failed writing vault seed: {e}")))?;
    fs::set_permissions(&seed_path, fs::Permissions::from_mode(0o600))
        .map_err(|e| PlatformError::Internal(format!("failed locking vault seed perms: {e}")))?;
    Ok(seed)
}

#[cfg(target_os = "macos")]
fn load_legacy_macos_vault_seed() -> PlatformResult<[u8; 32]> {
    let base = dirs::config_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| PlatformError::Internal("unable to locate macOS config dir".into()))?;
    let seed_path = base.join("mingor").join(".vault.key");
    let raw = fs::read(&seed_path)
        .map_err(|e| PlatformError::Internal(format!("failed reading legacy vault seed: {e}")))?;
    if raw.len() != 32 {
        return Err(PlatformError::Internal("invalid legacy vault seed".into()));
    }
    let mut seed = [0u8; 32];
    seed.copy_from_slice(&raw);
    Ok(seed)
}

#[cfg(target_os = "macos")]
fn derive_macos_aes_key() -> PlatformResult<LessSafeKey> {
    let seed = load_or_create_macos_vault_seed()?;
    let mut ctx = Sha256Context::new(&SHA256);
    ctx.update(&seed);
    ctx.update(b"ai.heymoss.desktop.vault.v1");
    ctx.update(macos_device_binding().as_bytes());
    let digest = ctx.finish();
    let unbound = UnboundKey::new(&AES_256_GCM, digest.as_ref())
        .map_err(|_| PlatformError::Internal("failed initializing AES-256-GCM key".into()))?;
    Ok(LessSafeKey::new(unbound))
}

#[cfg(target_os = "macos")]
fn derive_legacy_macos_aes_key() -> PlatformResult<LessSafeKey> {
    let seed = load_legacy_macos_vault_seed()?;
    let mut ctx = Sha256Context::new(&SHA256);
    ctx.update(&seed);
    ctx.update(b"ai.mingor.desktop.vault.v1");
    ctx.update(macos_device_binding().as_bytes());
    let digest = ctx.finish();
    let unbound = UnboundKey::new(&AES_256_GCM, digest.as_ref()).map_err(|_| {
        PlatformError::Internal("failed initializing legacy AES-256-GCM key".into())
    })?;
    Ok(LessSafeKey::new(unbound))
}

#[cfg(target_os = "macos")]
impl SecretProtectionProvider for MacOsPlatform {
    fn protect_secret_bytes(&self, plaintext: &[u8]) -> PlatformResult<Vec<u8>> {
        let key = derive_macos_aes_key()?;
        let rng = SystemRandom::new();
        let mut nonce_bytes = [0u8; NONCE_LEN];
        rng.fill(&mut nonce_bytes).map_err(|_| {
            PlatformError::Internal("CSPRNG failed generating AES-GCM nonce".into())
        })?;
        let nonce = Nonce::assume_unique_for_key(nonce_bytes);

        let mut in_out = plaintext.to_vec();
        key.seal_in_place_append_tag(nonce, Aad::from(MACOS_VAULT_MAGIC), &mut in_out)
            .map_err(|_| PlatformError::Internal("AES-256-GCM encryption failed".into()))?;

        let mut out = Vec::with_capacity(MACOS_VAULT_MAGIC.len() + NONCE_LEN + in_out.len());
        out.extend_from_slice(MACOS_VAULT_MAGIC);
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&in_out);
        Ok(out)
    }

    fn unprotect_secret_bytes(&self, ciphertext: &[u8]) -> PlatformResult<Vec<u8>> {
        let header_len = MACOS_VAULT_MAGIC.len() + NONCE_LEN;
        if ciphertext.len() < header_len + 16 {
            return Err(PlatformError::Internal(
                "invalid or corrupted macOS encrypted vault blob".into(),
            ));
        }
        let magic = &ciphertext[..8];
        let (key, aad_magic) = if magic == MACOS_VAULT_MAGIC {
            (derive_macos_aes_key()?, MACOS_VAULT_MAGIC)
        } else if magic == LEGACY_MACOS_VAULT_MAGIC {
            (derive_legacy_macos_aes_key()?, LEGACY_MACOS_VAULT_MAGIC)
        } else {
            return Err(PlatformError::Internal(
                "invalid or corrupted macOS encrypted vault blob".into(),
            ));
        };
        let mut nonce_bytes = [0u8; NONCE_LEN];
        nonce_bytes.copy_from_slice(&ciphertext[8..header_len]);
        let nonce = Nonce::assume_unique_for_key(nonce_bytes);

        let mut buf = ciphertext[header_len..].to_vec();
        let plain = key
            .open_in_place(nonce, Aad::from(aad_magic), &mut buf)
            .map_err(|_| {
                PlatformError::Internal("AES-256-GCM decryption or authentication failed".into())
            })?;
        Ok(plain.to_vec())
    }

    fn harden_secret_file_permissions(&self, path: &Path) -> PlatformResult<()> {
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .map_err(|e| PlatformError::Internal(format!("failed setting 0600 on vault: {e}")))
    }
}

