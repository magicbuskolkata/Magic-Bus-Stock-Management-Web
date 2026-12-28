const SETTINGS_LOCK_SALT = 'mb-settings-lock-v1:';
const SETTINGS_LOCK_HASH_HEX =
  'f37a218a97c07b941a28d1d7664f67c8bb690d28c29c465cb4a2a508395ab5b5';

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifySettingsPassword(input: string): Promise<boolean> {
  if (!input) return false;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Secure password verification is unavailable in this browser.');
  }
  const encoded = new TextEncoder().encode(`${SETTINGS_LOCK_SALT}${input}`);
  const digest = await subtle.digest('SHA-256', encoded);
  return timingSafeHexEqual(toHex(digest), SETTINGS_LOCK_HASH_HEX);
}
