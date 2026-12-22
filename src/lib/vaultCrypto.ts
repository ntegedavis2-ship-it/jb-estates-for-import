// Zero-knowledge browser-side encryption for the Owner-Only Staff Login Vault.
// Uses native Web Crypto API (PBKDF2-SHA256 + AES-256-GCM) so passwords are
// encrypted before leaving the browser and the vault passcode is never stored.

export const VAULT_VERIFIER_PLAINTEXT = 'VISMA_VAULT_OK_V1';
const PBKDF2_ITERATIONS = 210_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export interface EncryptedVaultBlob {
  ciphertext: string;
  iv: string;
  salt: string;
}

export interface VaultCredentialPayload {
  username: string;
  password: string;
}

function getSubtleCrypto(): SubtleCrypto {
  if (typeof globalThis === 'undefined' || !globalThis.crypto?.subtle) {
    throw new Error('Secure browser encryption is unavailable in this environment.');
  }
  return globalThis.crypto.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passcode: string, salt: Uint8Array): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(passcode),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptVaultPayload(
  plaintext: string,
  passcode: string,
): Promise<EncryptedVaultBlob> {
  const subtle = getSubtleCrypto();
  const salt = new Uint8Array(SALT_BYTES);
  const iv = new Uint8Array(IV_BYTES);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(passcode, salt);
  const encoded = new TextEncoder().encode(plaintext);
  const encryptedBuffer = await subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoded,
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
    iv: bytesToBase64(iv),
    salt: bytesToBase64(salt),
  };
}

export async function decryptVaultPayload(
  blob: EncryptedVaultBlob,
  passcode: string,
): Promise<string> {
  const subtle = getSubtleCrypto();
  const salt = base64ToBytes(blob.salt);
  const iv = base64ToBytes(blob.iv);
  const ciphertext = base64ToBytes(blob.ciphertext);

  const key = await deriveAesKey(passcode, salt);
  const decryptedBuffer = await subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource,
  );

  return new TextDecoder().decode(decryptedBuffer);
}

export async function encryptVaultCredential(
  credential: VaultCredentialPayload,
  passcode: string,
): Promise<EncryptedVaultBlob> {
  return encryptVaultPayload(JSON.stringify(credential), passcode);
}

export async function decryptVaultCredential(
  blob: EncryptedVaultBlob,
  passcode: string,
): Promise<VaultCredentialPayload | null> {
  try {
    const raw = await decryptVaultPayload(blob, passcode);
    const parsed = JSON.parse(raw) as Partial<VaultCredentialPayload>;
    if (typeof parsed.username === 'string' && typeof parsed.password === 'string') {
      return { username: parsed.username, password: parsed.password };
    }
    return null;
  } catch {
    return null;
  }
}
