// Passwords: scrypt with a random salt per password, parameters stored with the hash so they can be raised later,
// constant-time comparison, and a dummy verification for unknown numbers so a missing account costs the same time.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const N = 16_384, R = 8, P = 1, KEYLEN = 32, MAXMEM = 64 * 1024 * 1024;
export const PASSWORD_MIN = 8, PASSWORD_MAX = 128;

const derive = (password: string, salt: Buffer, n: number, r: number, p: number, keylen: number) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFKC'), salt, keylen, { N: n, r, p, maxmem: MAXMEM }, (e, key) => (e ? reject(e) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16), key = await derive(password, salt, N, R, P, KEYLEN);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
  // A corrupted row must not be able to ask for unbounded memory.
  if (!Number.isInteger(n) || n < 1024 || n > 1 << 17 || (n & (n - 1)) !== 0 || !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 4) return false;
  const salt = Buffer.from(parts[4]!, 'base64'), want = Buffer.from(parts[5]!, 'base64');
  if (salt.length < 8 || want.length < 16 || want.length > 64) return false;
  try { return timingSafeEqual(await derive(password, salt, n, r, p, want.length), want); } catch { return false; }
}

let dummy: Promise<string> | null = null;
/** A valid hash nobody knows the password of, for the unknown-number path. */
export const dummyHash = (): Promise<string> => (dummy ??= hashPassword(randomBytes(18).toString('base64')));

const COMMON = new Set(['password', 'passw0rd', 'qwertyuiop', 'asdfghjkl', 'iloveyou1', 'abcd1234', 'abc12345', '12345678', '123456789', '1234567890', '0123456789', '87654321', 'besrah123', 'besrah1234']);
export type PasswordProblem = 'short' | 'long' | 'digits_only' | 'repeated' | 'common' | 'phone';
/** Why a password is refused, or null when it is acceptable. `phone` is the stored `09…` number, if known. */
export function passwordProblem(password: unknown, phone?: string | null): PasswordProblem | null {
  if (typeof password !== 'string') return 'short';
  const chars = [...password];
  if (chars.length < PASSWORD_MIN) return 'short';
  if (chars.length > PASSWORD_MAX) return 'long';
  if (new Set(chars).size === 1) return 'repeated';
  if (/^[\d۰-۹٠-٩]+$/.test(password)) return 'digits_only';
  if (COMMON.has(password.toLowerCase())) return 'common';
  if (phone && password.replace(/[۰-۹٠-٩]/g, c => String(c.charCodeAt(0) & 0xF)).includes(phone.slice(1))) return 'phone';
  return null;
}
