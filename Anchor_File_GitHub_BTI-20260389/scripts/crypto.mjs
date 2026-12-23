import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

// Format: 4-byte magic + 12-byte nonce + 16-byte GCM tag + ciphertext.
const MAGIC = Buffer.from('AB26');
export function encrypt(plain, key = randomBytes(32)) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(MAGIC);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { key, bytes: Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), ciphertext]) };
}
export function decrypt(bytes, key) {
  if (bytes.length < 32 || !bytes.subarray(0, 4).equals(MAGIC)) throw new Error('Invalid envelope');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(4, 16));
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(bytes.subarray(16, 32));
  return Buffer.concat([decipher.update(bytes.subarray(32)), decipher.final()]);
}
