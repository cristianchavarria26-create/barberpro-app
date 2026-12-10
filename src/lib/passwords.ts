import { randomBytes, scrypt as scryptCallback, scryptSync, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

// One password scheme for owners and barbers: scrypt (N=16384, r=8, p=1, 64 bytes) with a random
// 16-byte salt per password, compared in constant time. Minimum 8 characters, maximum 200.

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 64;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;
export const MAX_FAILS = 5;
export const LOCK_MS = 15 * 60 * 1000;

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (password.length > PASSWORD_MAX) return "La contraseña es demasiado larga.";
  return null;
}

export async function scryptHash(password: string, salt: Buffer) {
  return scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, SCRYPT);
}

/** "s1$<salt>$<hash>" in base64. */
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `s1$${salt.toString("base64")}$${(await scryptHash(password, salt)).toString("base64")}`;
}

const DUMMY = randomBytes(16);

/** Checks a password against a stored hash. Also reads the old panel's "<salt hex>:<hash hex>" format. */
export async function verifyPassword(password: unknown, stored: string): Promise<boolean> {
  if (typeof password !== "string" || password.length > PASSWORD_MAX) {
    await scryptHash("x", DUMMY);
    return false;
  }
  if (stored.startsWith("s1$")) {
    const [, salt, hash] = stored.split("$");
    const expected = Buffer.from(hash ?? "", "base64");
    const actual = await scryptHash(password, Buffer.from(salt ?? "", "base64"));
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) {
    await scryptHash(password, DUMMY);
    return false;
  }
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Spends the same time as a real check, so a wrong email takes as long as a wrong password. */
export async function wasteTime(password: unknown) {
  await scryptHash(String(password ?? "").slice(0, PASSWORD_MAX), DUMMY);
}

export const newVersion = () => randomBytes(9).toString("base64url");

export function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
