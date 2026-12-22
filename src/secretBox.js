const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.WPP_DATA_DIR
  ? path.resolve(process.env.WPP_DATA_DIR)
  : path.join(__dirname, '..', 'data');
const ENC_PREFIX = 'enc:v1:';
const KEY_SALT = 'centralzap-secretbox-v1';

let cachedDerivedKey = null;
let ephemeralRawMaster = null;

function getMasterKey() {
  const envKey = String(process.env.WPP_MASTER_KEY || '').trim();
  if (envKey.length >= 16) {
    return crypto.scryptSync(envKey, KEY_SALT, 32);
  }
  if (cachedDerivedKey) return cachedDerivedKey;

  const keyFile = path.join(DATA_DIR, '.master.key');
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    let rawMaster = '';
    if (fs.existsSync(keyFile)) {
      const saved = fs.readFileSync(keyFile, 'utf8').trim();
      if (saved.length >= 32) rawMaster = saved;
    }
    if (!rawMaster) {
      rawMaster = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(keyFile, rawMaster, { mode: 0o600 });
    }
    cachedDerivedKey = crypto.scryptSync(rawMaster, KEY_SALT, 32);
    return cachedDerivedKey;
  } catch (err) {
    if (!ephemeralRawMaster) {
      ephemeralRawMaster = crypto.randomBytes(32).toString('hex');
      console.warn('[secretBox] Aviso: falha ao acessar .master.key; usando chave efêmera em memória:', err?.message || err);
    }
    return crypto.scryptSync(ephemeralRawMaster, KEY_SALT, 32);
  }
}

function isEncryptedSecret(value) {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

function encryptSecret(plaintext) {
  if (plaintext === null || plaintext === undefined) return '';
  const str = String(plaintext);
  if (!str) return '';
  if (isEncryptedSecret(str)) return str;
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

function decryptSecret(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (!str) return '';
  if (!isEncryptedSecret(str)) return str;
  const body = str.slice(ENC_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const ct = Buffer.from(parts[2], 'base64');
    if (iv.length !== 12 || tag.length !== 16) return '';
    const key = getMasterKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
    return plain.toString('utf8');
  } catch {
    return '';
  }
}

module.exports = {
  encryptSecret,
  decryptSecret,
  isEncryptedSecret,
};
