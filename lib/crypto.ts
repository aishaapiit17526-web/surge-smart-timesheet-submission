import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/*
 * Encrypts connector tokens (Jira, GitHub, Outlook) before they are saved in
 * ConnectorAccount, so someone who reads the database can't use them.
 * AES-256-GCM: the "tag" also proves the text wasn't changed.
 * Server only. The key is TOKEN_ENCRYPTION_KEY in .env: 32 random bytes as
 * base64, made with
 *   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 * Changing the key makes every saved token unreadable (people reconnect).
 */

const VERSION = "v1";

function readKey(base64Key: string | undefined): Buffer {
  const key = Buffer.from(base64Key ?? "", "base64");
  if (key.length !== 32) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY must be 32 random bytes in base64 (see lib/crypto.ts).",
    );
  }
  return key;
}

/** "secret" -> "v1:<iv>:<tag>:<encrypted>", all base64 */
export function encryptToken(
  plainText: string,
  base64Key: string | undefined = process.env.TOKEN_ENCRYPTION_KEY,
): string {
  const key = readKey(base64Key);
  // A fresh random IV every time, so the same token never encrypts the same way
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainText, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv, tag, encrypted]
    .map((part) => (typeof part === "string" ? part : part.toString("base64")))
    .join(":");
}

/** The reverse of encryptToken. Throws if the text was changed or the key is wrong. */
export function decryptToken(
  stored: string,
  base64Key: string | undefined = process.env.TOKEN_ENCRYPTION_KEY,
): string {
  const key = readKey(base64Key);
  const [version, iv, tag, encrypted] = stored.split(":");
  if (version !== VERSION || !iv || !tag || encrypted === undefined) {
    throw new Error("This token was not saved by encryptToken.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
