import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Encryption at rest for secrets a shop gives the platform (its Mercado Pago access token).
// AES-256-GCM with a random 12-byte IV per value; the shop id is bound as additional data, so a value
// copied into another shop's row does not decrypt there.
//
// Key: SHOP_SECRETS_KEY (any long random string; `openssl rand -base64 32`). While it is not set, a key
// is derived from DATABASE_URL (as barber sessions already do) so the feature works out of the box; each
// stored value says which key it used ("k1" env key, "k0" derived), so adding SHOP_SECRETS_KEY later
// keeps old values readable and new ones use the env key.

type KeyId = "k0" | "k1";

function keyFor(id: KeyId) {
  const source = id === "k1" ? process.env.SHOP_SECRETS_KEY?.trim() : process.env.DATABASE_URL;
  if (!source) return null;
  return createHash("sha256").update(`barberpro:shop-secrets:${id}:${source}`).digest();
}

const currentKeyId = (): KeyId => (process.env.SHOP_SECRETS_KEY?.trim() ? "k1" : "k0");

export function sealSecret(shopId: number, plain: string) {
  const id = currentKeyId();
  const key = keyFor(id);
  if (!key) throw new Error("No key available to encrypt shop secrets");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`shop:${shopId}`));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", id, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** The plain secret, or null when it cannot be read (wrong shop, changed key, tampered value). */
export function openSecret(shopId: number, sealed: string): string | null {
  const [version, id, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || (id !== "k0" && id !== "k1") || !iv || !tag || !data) return null;
  const key = keyFor(id);
  if (!key) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(`shop:${shopId}`));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
