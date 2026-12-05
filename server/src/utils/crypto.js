const crypto = require('node:crypto');
const { ENCRYPTION_KEY } = require('../config');

function getKeyBuffer() {
  return crypto.createHash('sha256').update(String(ENCRYPTION_KEY)).digest();
}

function encryptText(plainText) {
  const text = String(plainText || '');
  if (!text) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKeyBuffer(), iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptText(cipherText) {
  const raw = String(cipherText || '');
  if (!raw || !raw.includes(':')) return raw;
  try {
    const [ivHex, tagHex, dataHex] = raw.split(':');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getKeyBuffer(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

function maskSecret(secret) {
  const s = String(secret || '');
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

module.exports = { encryptText, decryptText, maskSecret };
