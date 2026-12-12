use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{
    engine::general_purpose::{STANDARD as BASE64_STD, URL_SAFE_NO_PAD},
    Engine as _,
};
use rand::RngCore;

use crate::error::{AppError, AppResult};

const NONCE_LEN: usize = 12;

/// Enkripsi plaintext menggunakan AES-256-GCM dengan nonce 96-bit acak.
/// Output: base64(nonce || ciphertext_with_tag).
pub fn encrypt_secret(key: &[u8; 32], plaintext: &str) -> AppResult<String> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::Internal(format!("Invalid AES key: {e}")))?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    rand::rngs::OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_bytes())
        .map_err(|e| AppError::Internal(format!("AES encryption failed: {e}")))?;

    let mut combined = Vec::with_capacity(NONCE_LEN + ciphertext.len());
    combined.extend_from_slice(&nonce_bytes);
    combined.extend_from_slice(&ciphertext);
    Ok(BASE64_STD.encode(combined))
}

/// Dekripsi hasil `encrypt_secret` di memori.
pub fn decrypt_secret(key: &[u8; 32], encoded: &str) -> AppResult<String> {
    let data = BASE64_STD
        .decode(encoded.trim())
        .map_err(|e| AppError::Internal(format!("Invalid base64 secret: {e}")))?;
    if data.len() <= NONCE_LEN {
        return Err(AppError::Internal("Corrupted encrypted secret".into()));
    }
    let (nonce_bytes, ciphertext) = data.split_at(NONCE_LEN);
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::Internal(format!("Invalid AES key: {e}")))?;
    let nonce = Nonce::from_slice(nonce_bytes);

    let plaintext = cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| AppError::Internal("Failed to decrypt secret".into()))?;
    String::from_utf8(plaintext)
        .map_err(|e| AppError::Internal(format!("Decrypted secret is not UTF-8: {e}")))
}

/// Mask secret agar hanya 4 karakter terakhir yang tampil (mis. `••••••••9f2a`).
pub fn mask_secret(plaintext: &str) -> String {
    let chars: Vec<char> = plaintext.chars().collect();
    if chars.len() <= 4 {
        return "••••".to_string();
    }
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("••••••••{tail}")
}

/// Generate token URL-safe acak (24 byte = 32 char base64url).
pub fn generate_url_safe_token(num_bytes: usize) -> String {
    let mut bytes = vec![0u8; num_bytes];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_encrypt_decrypt_roundtrip() {
        let key = [7u8; 32];
        let secret = "saweria-live-secret-9f2a";
        let enc1 = encrypt_secret(&key, secret).unwrap();
        let enc2 = encrypt_secret(&key, secret).unwrap();
        assert_ne!(enc1, enc2, "nonce acak harus menghasilkan ciphertext berbeda");
        assert_eq!(decrypt_secret(&key, &enc1).unwrap(), secret);
        assert_eq!(decrypt_secret(&key, &enc2).unwrap(), secret);
    }

    #[test]
    fn test_decrypt_wrong_key_fails() {
        let key1 = [1u8; 32];
        let key2 = [2u8; 32];
        let enc = encrypt_secret(&key1, "my-secret").unwrap();
        assert!(decrypt_secret(&key2, &enc).is_err());
    }

    #[test]
    fn test_mask_secret() {
        assert_eq!(mask_secret("abcd12349f2a"), "••••••••9f2a");
        assert_eq!(mask_secret("1234"), "••••");
    }

    #[test]
    fn test_generate_url_safe_token() {
        let t1 = generate_url_safe_token(24);
        let t2 = generate_url_safe_token(24);
        assert_eq!(t1.len(), 32);
        assert_ne!(t1, t2);
        assert!(!t1.contains('+') && !t1.contains('/'));
    }
}
