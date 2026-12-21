const dns = require('dns').promises;
const net = require('net');

function stripBrackets(host) {
  return String(host || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
}

function isPrivateIp(rawIp) {
  const ip = stripBrackets(rawIp);
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith('::ffff:')) {
    const rest = ip.slice(7);
    if (net.isIPv4(rest)) return isPrivateIp(rest);
    const hexMatch = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateIp(v4);
    }
    return true;
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    // Unique local fc00::/7 and link-local fe80::/10 and multicast ff00::/8
    if (/^(fc|fd|fe[89ab]|ff)/i.test(ip)) return true;
    return false;
  }

  return false;
}

function isPrivateHostname(rawHost) {
  const h = stripBrackets(rawHost);
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (net.isIP(h)) return isPrivateIp(h);
  return false;
}

function validateWebhookUrl(raw, { nodeEnv = process.env.NODE_ENV || 'development' } = {}) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    return { ok: false, error: 'URL de webhook inválida.' };
  }
  const allowHttp = nodeEnv !== 'production' && u.protocol === 'http:';
  if (u.protocol !== 'https:' && !allowHttp) {
    return { ok: false, error: 'Webhook deve usar HTTPS.' };
  }
  if (u.username || u.password) {
    return { ok: false, error: 'URL de webhook não pode conter credenciais embutidas.' };
  }
  const host = stripBrackets(u.hostname);
  if (isPrivateHostname(host)) {
    return { ok: false, error: 'Webhook para endereço interno/rede local não é permitido.' };
  }
  const allow = String(process.env.WEBHOOK_ALLOW_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (allow.length > 0 && !allow.includes(host)) {
    return { ok: false, error: 'Domínio do webhook não está na lista permitida (WEBHOOK_ALLOW_HOSTS).' };
  }
  return { ok: true, url: u.toString(), hostname: host };
}

async function validateWebhookUrlWithDns(raw, opts) {
  const res = validateWebhookUrl(raw, opts);
  if (!res.ok) return res;
  if (net.isIP(res.hostname)) return res;
  try {
    const records = await dns.lookup(res.hostname, { all: true });
    if (!records.length || records.some((r) => isPrivateIp(r.address))) {
      return { ok: false, error: 'O domínio do webhook resolve para um IP privado/local.' };
    }
  } catch {
    return { ok: false, error: 'Não foi possível resolver o domínio do webhook.' };
  }
  return res;
}

module.exports = {
  isPrivateIp,
  isPrivateHostname,
  validateWebhookUrl,
  validateWebhookUrlWithDns,
};
