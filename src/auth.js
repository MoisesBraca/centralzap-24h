const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.WPP_DATA_DIR || path.join(__dirname, '..', 'data');
const SECRET_ENV = process.env.WPP_CRM_SECRET || '';
// Default: 24h sliding session (override with WPP_TOKEN_TTL_HOURS=0 only if explicitly desired)
const TOKEN_TTL_HOURS = process.env.WPP_TOKEN_TTL_HOURS !== undefined ? Number(process.env.WPP_TOKEN_TTL_HOURS) : 24;
const TOKEN_TTL_MS = TOKEN_TTL_HOURS > 0 ? TOKEN_TTL_HOURS * 60 * 60 * 1000 : 0;
const TOKEN_TTL_SECONDS = TOKEN_TTL_HOURS > 0 ? Math.round(TOKEN_TTL_HOURS * 3600) : 365 * 24 * 60 * 60;

let cachedSecret = null;
function getSecret() {
  if (SECRET_ENV && SECRET_ENV.length >= 16) return SECRET_ENV;
  if (cachedSecret) return cachedSecret;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const secretFile = path.join(DATA_DIR, '.auth.secret');
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, 'utf8').trim();
      if (saved.length >= 32) {
        cachedSecret = saved;
        return cachedSecret;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    cachedSecret = generated;
    return cachedSecret;
  } catch {
    if ((process.env.NODE_ENV || 'development') !== 'production') {
      cachedSecret = crypto.randomBytes(32).toString('hex');
      console.warn('[auth] Aviso: falha ao gravar .auth.secret; usando segredo aleatório efêmero em memória.');
      return cachedSecret;
    }
    throw new Error('WPP_CRM_SECRET não definido (mínimo 16 caracteres).');
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  // New format: scrypt:salt:hash
  if (stored.startsWith('scrypt:')) {
    const parts = stored.split(':');
    if (parts.length !== 3) return false;
    const [, salt, original] = parts;
    const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
    try {
      return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(original, 'hex'));
    } catch {
      return false;
    }
  }
  // Legacy format: salt:pbkdf2hash (kept for backward compat, will be upgraded on next password set)
  if (stored.includes(':')) {
    const [salt, original] = stored.split(':');
    if (!salt || !original || !/^[a-f0-9]+$/i.test(original)) return false;
    const hash = crypto.pbkdf2Sync(String(password), salt, 10000, 32, 'sha256').toString('hex');
    try {
      return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(original, 'hex'));
    } catch {
      return false;
    }
  }
  return false;
}

function signToken(payload) {
  const data = Buffer.from(
    JSON.stringify({ ...payload, jti: crypto.randomBytes(8).toString('hex'), iat: Date.now() })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;
  const expected = crypto.createHmac('sha256', getSecret()).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object') return null;
    if (payload.iat && TOKEN_TTL_MS > 0 && Date.now() - Number(payload.iat) > TOKEN_TTL_MS) return null;
    return payload;
  } catch {
    return null;
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  TOKEN_TTL_HOURS,
  TOKEN_TTL_SECONDS,
};
