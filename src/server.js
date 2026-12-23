const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const db = require('./db');
const auth = require('./auth');
const { validateWebhookUrl } = require('./urlGuard');
const { WppManager, MEDIA_DIR, AVATARS_DIR, normalizeRecipient } = require('./wppManager');
const { showWindowsToast } = require('./winNotify');
const { AutoUpdater, CURRENT_VERSION } = require('./updater');
const { CopilotService } = require('./copilot');
const validators = require('./validators');
const { BackupManager } = require('./backup');

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const NODE_ENV = process.env.NODE_ENV || 'development';
const INTERNAL_TOKEN = process.env.WPP_INTERNAL_TOKEN || crypto.randomBytes(24).toString('hex');

const sseClients = new Set(); // { res, userId, role, canViewAudit, condoId }
const trayClients = new Set();
let uiFocused = false;
let desktopNotificationsEnabled = true;
const backupManager = new BackupManager({ db: db.db, dataDir: db.DATA_DIR });

// --- Security helpers ---
const CORS_ALLOWED_ORIGINS = new Set(
  String(process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean)
);
const securityEventThrottle = new Map();
const loginFailBuckets = new Map();

function getRequestIp(req) {
  const remote = req.socket?.remoteAddress || '';
  if (remote === '::1' || remote === '::ffff:127.0.0.1' || remote === '127.0.0.1') return remote;
  // Only trust X-Forwarded-For when explicitly configured behind a proxy
  if (process.env.TRUST_PROXY === '1') {
    const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xf) return xf;
  }
  return remote;
}

function isLoopbackIp(ip) {
  return ip === '::1' || ip === '127.0.0.1' || ip === '::ffff:127.0.0.1' || ip.startsWith('::ffff:127.');
}

function isHttpsRequest(req) {
  if (req.socket?.encrypted) return true;
  if (process.env.TRUST_PROXY === '1') {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (proto === 'https') return true;
  }
  return false;
}

function isOriginAllowed(req, originRaw) {
  const origin = String(originRaw || '').trim().replace(/\/+$/, '').toLowerCase();
  if (!origin) return { allowed: true, crossOrigin: false };
  const host = String(req.headers.host || '').trim().toLowerCase();
  if (host && (origin === `http://${host}` || origin === `https://${host}`)) {
    return { allowed: true, crossOrigin: false };
  }
  if (CORS_ALLOWED_ORIGINS.has(origin)) {
    return { allowed: true, crossOrigin: true };
  }
  return { allowed: false, crossOrigin: true };
}

function checkOriginPolicy(req, res) {
  const originHeader = req.headers.origin;
  const method = String(req.method || 'GET').toUpperCase();
  const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';

  if (originHeader) {
    const check = isOriginAllowed(req, originHeader);
    if (check.allowed && check.crossOrigin) {
      res.setHeader('Access-Control-Allow-Origin', String(originHeader).trim());
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Internal-Token');
    }
    if (method === 'OPTIONS') {
      if (check.allowed) {
        res.writeHead(204);
        res.end();
      } else {
        sendJson(res, 403, { error: 'Origem não autorizada (CORS).' });
      }
      return false;
    }
    if (!check.allowed && isMutating && !hasValidInternalToken(req)) {
      recordSecurityEvent({
        action: 'security_origin_blocked',
        req,
        detail: `Bloqueada requisição ${method} ${req.url} de origem não autorizada: ${String(originHeader).slice(0, 120)}`,
        alertSupervisor: true,
        throttleKey: `origin:${getRequestIp(req)}`,
      });
      sendJson(res, 403, { error: 'Origem da requisição não autorizada.' });
      return false;
    }
    return true;
  }

  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return false;
  }

  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (isMutating && secFetchSite === 'cross-site' && !hasValidInternalToken(req)) {
    recordSecurityEvent({
      action: 'security_origin_blocked',
      req,
      detail: `Bloqueada requisição cross-site (${method} ${req.url}) via Sec-Fetch-Site.`,
      alertSupervisor: true,
      throttleKey: `cross-site:${getRequestIp(req)}`,
    });
    sendJson(res, 403, { error: 'Requisição cross-site bloqueada por segurança.' });
    return false;
  }
  return true;
}

function getUserCondoScope(user) {
  if (!user || user.role === 'admin') return null;
  const cid = Number(user.condo_id || 0);
  return Number.isInteger(cid) && cid > 0 ? cid : null;
}

function canUserAccessSession(user, sessionName) {
  const scope = getUserCondoScope(user);
  if (scope === null) return true;
  if (!sessionName) return false;
  const cfg = db.getSessionConfig(sessionName);
  return Number(cfg?.condo_id || 0) === scope;
}

function canUserAccessTicket(user, ticket) {
  const scope = getUserCondoScope(user);
  if (scope === null) return true;
  if (!ticket) return false;
  if (Number(ticket.condo_id || 0) === scope) return true;
  return canUserAccessSession(user, ticket.session_name);
}

function filterSessionsByScope(sessions, user) {
  const scope = getUserCondoScope(user);
  if (scope === null) return sessions;
  return (sessions || []).filter((s) => {
    const name = typeof s === 'string' ? s : s?.name || s?.session_name || '';
    return canUserAccessSession(user, name);
  });
}

function recordSecurityEvent({ action, req = null, user = null, detail = '', alertSupervisor = false, throttleKey = '' }) {
  try {
    const now = Date.now();
    if (throttleKey) {
      const last = securityEventThrottle.get(throttleKey) || 0;
      if (now - last < 60 * 1000) return;
      securityEventThrottle.set(throttleKey, now);
      if (securityEventThrottle.size > 2000) {
        for (const [k, t] of securityEventThrottle) if (now - t > 5 * 60 * 1000) securityEventThrottle.delete(k);
      }
    }
    const ip = req ? getRequestIp(req) : '';
    const actorName = user?.name || 'Sistema / Anônimo';
    const actorEmail = user?.email || ip || 'desconhecido';
    const actorRole = user?.role || 'system';
    const safeDetail = String(detail || '').slice(0, 600);
    db.createAuditLog({
      action,
      actor_user_id: user?.id || null,
      actor_name: actorName,
      actor_email: actorEmail,
      actor_role: actorRole,
      original_body: safeDetail,
    });
    if (alertSupervisor) {
      broadcast('audit-alert', {
        action,
        label: formatAuditActionLabel(action),
        detail: safeDetail,
        actor_name: actorName,
        created_at: new Date().toISOString(),
      });
    }
  } catch {}
}

function setSecurityHeaders(req, res, { api = false } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  // CSP: allow self + inline styles already used by the panel; scripts strictly from self
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '));
  if (isHttpsRequest(req) || (process.env.FORCE_HTTPS === '1' && !isLoopbackIp(getRequestIp(req)))) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (api) res.setHeader('Cache-Control', 'no-store');
}

// --- Simple in-memory rate limit (per IP) ---
const rateBuckets = new Map();
function rateLimit(req, { windowMs, max, key = '' }) {
  const ip = getRequestIp(req) || 'unknown';
  const now = Date.now();
  const bucketKey = `${key}:${ip}`;
  let b = rateBuckets.get(bucketKey);
  if (!b || now - b.start > windowMs) {
    b = { start: now, count: 0 };
    rateBuckets.set(bucketKey, b);
  }
  b.count += 1;
  // lazy cleanup
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (now - v.start > windowMs) rateBuckets.delete(k);
  }
  return b.count <= max;
}

function requireRateLimit(req, res, opts) {
  if (rateLimit(req, opts)) return true;
  sendJson(res, 429, { error: 'Muitas tentativas. Aguarde um momento e tente novamente.' });
  return false;
}

// --- Auth (Bearer token) ---
function parseCookies(req) {
  const raw = String(req.headers['cookie'] || '');
  const out = {};
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx < 0) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v || '');
  });
  return out;
}

function getBearerToken(req) {
  const h = String(req.headers['authorization'] || '');
  if (h.toLowerCase().startsWith('bearer ')) return h.slice(7).trim();
  return '';
}

function getAuthUser(req, { allowQueryToken = false, allowCookie = true } = {}) {
  let token = getBearerToken(req);
  if (!token && allowCookie) {
    const cookies = parseCookies(req);
    if (cookies.wpp_token) token = cookies.wpp_token;
  }
  if (!token && allowQueryToken) {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      token = String(url.searchParams.get('token') || '');
    } catch {}
  }
  const payload = auth.verifyToken(token);
  if (!payload || !payload.userId) return null;
  const user = db.getUserById(payload.userId);
  if (!user || !user.active) return null;
  if (Number(payload.tv || 1) !== Number(user.token_version || 1)) return null;
  return { ...user, tokenPayload: payload };
}

function setAuthCookie(req, res, token) {
  const secure = process.env.COOKIE_SECURE === '1' || isHttpsRequest(req) ? '; Secure' : '';
  const maxAge = auth.TOKEN_TTL_SECONDS;
  res.setHeader('Set-Cookie', `wpp_token=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`);
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', 'wpp_token=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
}

function requireAuth(req, res, { allowQueryToken = false, allowCookie = true, roles = null } = {}) {
  const user = getAuthUser(req, { allowQueryToken, allowCookie });
  if (!user) {
    sendJson(res, 401, { error: 'Não autenticado. Faça login para continuar.' });
    return null;
  }
  if (roles && !roles.includes(user.role)) {
    recordSecurityEvent({
      action: 'security_access_denied',
      req,
      user,
      detail: `Acesso negado em ${req.method} ${req.url} (perfil ${user.role})`,
      throttleKey: `denied:${user.id}:${req.url}`,
    });
    sendJson(res, 403, { error: 'Sem permissão para esta ação.' });
    return null;
  }
  return user;
}

function hasValidInternalToken(req) {
  if (!isLoopbackIp(getRequestIp(req))) return false;
  const provided = String(req.headers['x-internal-token'] || '');
  if (!provided || !INTERNAL_TOKEN) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(INTERNAL_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function safeErrorMessage(err) {
  const msg = err && err.message ? String(err.message).trim() : 'Erro interno.';
  // Guard against cryptic minified WhatsApp Web errors (e.g. "t")
  if (msg.length <= 2) return 'Erro ao processar solicitação no WhatsApp. Tente novamente.';
  // Do not leak stack/paths; keep known operational messages
  if (msg.length < 200 && !msg.includes('\\') && !msg.includes('/') && !msg.includes('node:')) return msg;
  return 'Erro interno ao processar a solicitação.';
}

function csvCell(val) {
  let s = String(val == null ? '' : val).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // Prevent CSV formula injection in Excel/LibreOffice
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function formatAuditActionLabel(action) {
  const map = {
    message_delete_everyone: 'Apagou mensagem (para todos)',
    message_delete_me: 'Apagou mensagem (para mim)',
    message_revoked_remote: 'Mensagem apagada no WhatsApp',
    user_create: 'Criou usuário',
    user_update: 'Editou usuário / privilégios',
    user_delete: 'Excluiu usuário',
    password_change: 'Alterou senha',
    session_delete: 'Excluiu conta WhatsApp',
    session_logout: 'Deslogou conta WhatsApp',
    pin_create: 'Salvou balão de plantão',
    pin_append: 'Adicionou ao balão de plantão',
    pin_resolve: 'Concluiu balão de plantão',
    pin_reopen: 'Reabriu balão de plantão',
    pin_delete: 'Removeu balão de plantão',
    system_update: 'Atualizou o sistema',
    auth_login_failed: 'Tentativa de login inválida',
    auth_bruteforce_blocked: 'Bloqueio por excesso de tentativas de login',
    security_access_denied: 'Acesso negado (permissão/condomínio)',
    security_origin_blocked: 'Origem cross-site bloqueada (CSRF/CORS)',
    security_upload_blocked: 'Upload suspeito bloqueado',
    backup_manual: 'Backup manual do banco de dados',
    balloon_create: 'Criou balão de fila',
    balloon_delete: 'Removeu balão de fila',
    balloon_add_msg: 'Enviou mensagem para balão',
  };
  return map[action] || action || 'Evento';
}

function revokeUserSse(userId) {
  if (!userId) return;
  for (const entry of sseClients) {
    if (entry.userId !== userId) continue;
    try {
      entry.res.write(`event: permissions-updated\ndata: ${JSON.stringify({ revoked: true })}\n\n`);
      entry.res.end();
    } catch {}
    sseClients.delete(entry);
  }
}

function notifyUserPermissionsChanged(updatedUser, { deleted = false } = {}) {
  if (!updatedUser?.id) return;
  for (const entry of sseClients) {
    if (entry.userId !== updatedUser.id) continue;
    try {
      if (deleted || !updatedUser.active) {
        entry.res.write(`event: permissions-updated\ndata: ${JSON.stringify({ revoked: true })}\n\n`);
        entry.res.end();
        sseClients.delete(entry);
      } else {
        entry.role = updatedUser.role;
        entry.canViewAudit = db.hasPermission(updatedUser, 'can_view_audit');
        entry.condoId = getUserCondoScope(updatedUser);
        entry.res.write(`event: permissions-updated\ndata: ${JSON.stringify({ user: updatedUser })}\n\n`);
      }
    } catch {
      sseClients.delete(entry);
    }
  }
}

function eventAllowedForCondoScope(eventName, payload, condoId) {
  if (!condoId || !payload) return true;
  const scope = Number(condoId);
  const checkSession = (sName) => sName && Number(db.getSessionConfig(sName)?.condo_id || 0) === scope;
  const checkTicketId = (tid) => {
    const tk = tid ? db.getTicketById(Number(tid)) : null;
    if (!tk) return false;
    return Number(tk.condo_id || 0) === scope || checkSession(tk.session_name);
  };
  if (eventName === 'ticket-update') {
    return Number(payload.condo_id || 0) === scope || checkSession(payload.session_name);
  }
  if (eventName === 'message') {
    if (payload.ticket) return Number(payload.ticket.condo_id || 0) === scope || checkSession(payload.ticket.session_name);
    return checkTicketId(payload.ticket_id) || checkSession(payload.session_name || payload.message?.session_name);
  }
  if (eventName === 'message-deleted' || eventName === 'messages-synced') {
    return checkTicketId(payload.ticket_id);
  }
  if (eventName === 'call-event') {
    return checkSession(payload.sessionName) || checkTicketId(payload.ticketId);
  }
  if (eventName === 'pin-updated' && payload.pin) {
    const p = payload.pin;
    if (!p.ticket_id && !p.session_name) return true;
    return checkTicketId(p.ticket_id) || checkSession(p.session_name);
  }
  if (eventName === 'radar-updated' && payload.radar) {
    return checkTicketId(payload.radar.ticket_id);
  }
  if (eventName === 'presence') {
    return checkSession(payload.sessionName) || checkTicketId(payload.ticketId);
  }
  return true;
}

function broadcast(eventName, payload) {
  for (const entry of sseClients) {
    try {
      const canAudit = entry.role === 'admin' || Boolean(entry.canViewAudit);
      // Real-time audit alerts must NEVER leak to users without audit permission
      if (eventName === 'audit-alert' && !canAudit) continue;
      if (entry.condoId && !eventAllowedForCondoScope(eventName, payload, entry.condoId)) continue;

      let outPayload = payload;
      if (eventName === 'balloons-updated') {
        outPayload = { balloons: db.listChatBalloons({ scopeCondoId: entry.condoId || null }) };
      } else if (entry.condoId && eventName === 'sessions' && payload) {
        const allowName = (s) => {
          const name = typeof s === 'string' ? s : s?.name || s?.session_name || '';
          return name && Number(db.getSessionConfig(name)?.condo_id || 0) === Number(entry.condoId);
        };
        outPayload = {
          sessions: (payload.sessions || []).filter(allowName),
          savedSessions: (payload.savedSessions || []).filter(allowName),
          sessionConfigs: (payload.sessionConfigs || []).filter((c) => Number(c.condo_id || 0) === Number(entry.condoId)),
        };
      } else if (!canAudit && eventName === 'message-deleted' && payload) {
        outPayload = {
          wa_id: payload.wa_id,
          ticket_id: payload.ticket_id,
          message: payload.message ? db.sanitizeMessageForRole(payload.message, false) : null,
        };
      } else if (!canAudit && eventName === 'message' && payload?.message) {
        outPayload = {
          ...payload,
          message: db.sanitizeMessageForRole(payload.message, false),
        };
      }

      entry.res.write(`event: ${eventName}\ndata: ${JSON.stringify(outPayload)}\n\n`);
    } catch {
      sseClients.delete(entry);
    }
  }
  // Fire native Windows 10/11 Toast whenever the window is minimized, unfocused, or closed
  if (eventName === 'call-event' && payload?.status === 'ringing_in') {
    const windowIsAway = sseClients.size === 0 || !uiFocused;
    if (desktopNotificationsEnabled && windowIsAway) {
      const imagePath = payload.avatarUrl ? path.join(AVATARS_DIR, path.basename(payload.avatarUrl)) : '';
      showWindowsToast({
        title: '📞 Ligação recebida',
        subtitle: payload.sessionLabel ? `CentralZap 24h • ${payload.sessionLabel}` : 'CentralZap 24h',
        body: payload.contactName || payload.contactPhone || 'Chamada WhatsApp',
        imagePath,
        url: `http://127.0.0.1:${PORT}`,
        ticketId: payload.ticketId || '',
        dataDir: db.DATA_DIR,
        internalToken: INTERNAL_TOKEN,
      });
    }
  }
  if (eventName === 'message' && payload?.message && !payload.message.from_me) {
    const windowIsAway = sseClients.size === 0 || !uiFocused;
    if (desktopNotificationsEnabled && windowIsAway) {
      const t = payload.ticket || {};
      const m = payload.message || {};
      const isEmerg = t.priority === 'emergency' && t.status !== 'resolved';
      const sender = t.contact_name || t.contact_phone || 'Nova mensagem';
      const phoneLabel = t.session_label || t.session_name || '';
      const imagePath = t.avatar_url ? path.join(AVATARS_DIR, path.basename(t.avatar_url)) : '';
      showWindowsToast({
        title: `${isEmerg ? '🚨 ' : ''}${sender}`,
        subtitle: phoneLabel ? `CentralZap 24h • ${phoneLabel}` : 'CentralZap 24h',
        body: m.body === '[call_log]' ? '📞 Chamada de voz/vídeo' : m.body || '[Nova mensagem]',
        imagePath,
        url: `http://127.0.0.1:${PORT}`,
        ticketId: t.id || '',
        dataDir: db.DATA_DIR,
        internalToken: INTERNAL_TOKEN,
      });
    }
  }
  // Background Radar Inteligente hooks (never blocks SSE delivery)
  if (eventName === 'message' && payload?.ticket && payload?.message) {
    try {
      onRealtimeMessageForRadar(payload.ticket, payload.message);
    } catch {}
  } else if (eventName === 'message-media' && payload?.ticket_id && payload?.wa_id) {
    try {
      onRealtimeMediaForRadar(payload);
    } catch {}
  }
}

setInterval(() => {
  for (const entry of sseClients) {
    try { entry.res.write(': keep-alive\n\n'); } catch { sseClients.delete(entry); }
  }
  for (const res of trayClients) {
    try { res.write(': keep-alive\n\n'); } catch { trayClients.delete(res); }
  }
}, 20000);

const wpp = new WppManager(broadcast);
const updater = new AutoUpdater({
  dataDir: db.DATA_DIR,
  onStatusChange: (status) => broadcast('update-status', status),
});
const copilot = new CopilotService({
  dataDir: db.DATA_DIR,
  mediaDir: MEDIA_DIR,
  db,
});

// --- Radar Inteligente de Antecipação (background debounce + quota-safe triage) ---
const radarTimers = new Map();
const radarInFlight = new Set();
const radarAutoRuns = [];

function cancelRadarTimer(ticketId) {
  const tid = Number(ticketId);
  if (radarTimers.has(tid)) {
    clearTimeout(radarTimers.get(tid));
    radarTimers.delete(tid);
  }
}

function isShortAudioFile(mediaUrl, mediaMime, msgType) {
  const isAudio =
    String(mediaMime || '').toLowerCase().startsWith('audio/') ||
    msgType === 'ptt' ||
    msgType === 'audio';
  if (!isAudio || !mediaUrl) return false;
  const full = path.resolve(MEDIA_DIR, path.basename(String(mediaUrl)));
  if (!full.startsWith(path.resolve(MEDIA_DIR) + path.sep) || !fs.existsSync(full)) return false;
  try {
    const st = fs.statSync(full);
    // ~2 minutes of WhatsApp OGG/Opus is typically < 500 KB; cap at 2.5 MB for safety
    return st.size > 0 && st.size <= 2.5 * 1024 * 1024;
  } catch {
    return false;
  }
}

async function runTicketRadarAnalysis(ticketId, { manual = false } = {}) {
  const tid = Number(ticketId);
  if (!tid || radarInFlight.has(tid)) return db.getTicketRadar(tid);
  const ticket = db.getTicketById(tid);
  if (!ticket) return null;

  const cid = String(ticket.chat_id || '').toLowerCase();
  if (cid.endsWith('@newsletter') || cid.endsWith('@broadcast') || cid.endsWith('@bot')) return null;

  const stateCop = copilot.getPublicState();
  if (!stateCop.ready || (!manual && copilot.config.features.radar === false)) return null;
  if (!manual && ticket.is_group && copilot.config.features.radarIgnoreGroups !== false) return null;

  const messages = db.listMessagesByTicket(tid, 16, false);
  const valid = messages.filter((m) => !m.deleted);
  if (!valid.length) return null;
  const latest = valid[valid.length - 1];
  if (latest.from_me) {
    const answered = db.markTicketRadarAnswered(tid);
    if (answered) broadcast('radar-updated', { radar: answered });
    return answered;
  }

  // Quota guard on automatic background runs (max 12 auto calls/min)
  if (!manual) {
    const now = Date.now();
    while (radarAutoRuns.length && now - radarAutoRuns[0] > 60 * 1000) radarAutoRuns.shift();
    if (radarAutoRuns.length >= 12) return db.getTicketRadar(tid);
    radarAutoRuns.push(now);
  }

  radarInFlight.add(tid);
  try {
    let audioTranscript = '';
    // Pre-transcribe short incoming audio automatically (when enabled & media already on disk)
    const allowAutoAudio = manual || copilot.config.features.radarAutoAudio !== false;
    if (
      allowAutoAudio &&
      copilot.config.features.transcribe !== false &&
      isShortAudioFile(latest.media_url, latest.media_mime, latest.type)
    ) {
      try {
        const tr = await copilot.transcribeAudio({
          waId: latest.wa_id,
          mediaUrl: latest.media_url,
          mediaMime: latest.media_mime,
          contactName: ticket.contact_name || ticket.contact_phone || 'Contato',
        });
        if (tr?.transcript) {
          audioTranscript = tr.transcript;
          broadcast('ai-inline-ready', {
            ticket_id: tid,
            wa_id: latest.wa_id,
            kind: 'transcribe',
            result: { ...tr, kind: 'transcribe' },
          });
        }
      } catch (e) {
        console.error('[radar-audio]', e?.message || e);
      }
    }

    const analyzed = await copilot.analyzeTicketRadar({
      contactName: ticket.contact_name || ticket.contact_phone || 'Contato',
      sessionLabel: ticket.session_label || ticket.session_name,
      messages: valid,
      condoRules: db.listCondoRules(),
      audioTranscript,
    });

    // Race check: did operator reply while AI was running?
    const freshMsgs = db.listMessagesByTicket(tid, 4, false).filter((m) => !m.deleted);
    if (freshMsgs.length && freshMsgs[freshMsgs.length - 1].from_me) {
      const answered = db.markTicketRadarAnswered(tid);
      if (answered) broadcast('radar-updated', { radar: answered });
      return answered;
    }

    const saved = db.upsertTicketRadar(tid, {
      ...analyzed,
      status: 'ready',
    });
    broadcast('radar-updated', { radar: saved });
    return saved;
  } catch (err) {
    console.error('[radar]', err?.message || err);
    // Do not leave stuck in "analyzing"
    const existing = db.getTicketRadar(tid);
    if (existing && existing.status === 'analyzing') {
      const recovered = db.upsertTicketRadar(tid, {
        needs_reply: existing.needs_reply,
        status: 'ready',
        summary: existing.summary === 'Analisando mensagem...' ? 'Aguardando atendimento' : existing.summary,
      });
      broadcast('radar-updated', { radar: recovered });
    }
    if (manual) throw err;
    return null;
  } finally {
    radarInFlight.delete(tid);
  }
}

function onRealtimeMessageForRadar(ticket, message) {
  if (!ticket?.id || !message || message.deleted) return;
  const tid = Number(ticket.id);
  if (message.from_me) {
    cancelRadarTimer(tid);
    const answered = db.markTicketRadarAnswered(tid);
    if (answered) broadcast('radar-updated', { radar: answered });
    return;
  }
  const cid = String(ticket.chat_id || '').toLowerCase();
  if (cid.endsWith('@newsletter') || cid.endsWith('@broadcast') || cid.endsWith('@bot')) return;
  if (message.body === '[call_log]') return;
  if (ticket.is_group && copilot.config.features.radarIgnoreGroups !== false) return;
  if (!copilot.getPublicState().ready || copilot.config.features.radar === false) return;

  const existing = db.getTicketRadar(tid);
  const waitingSince = existing?.needs_reply && existing.waiting_since ? existing.waiting_since : Number(message.timestamp || Date.now());
  const pendingRow = db.upsertTicketRadar(tid, {
    needs_reply: existing?.needs_reply || false,
    urgency: existing?.needs_reply ? existing.urgency : 'normal',
    category: existing?.needs_reply ? existing.category : 'Analisando...',
    cat_icon: existing?.needs_reply ? existing.cat_icon : '✨',
    summary: existing?.needs_reply ? existing.summary : 'Analisando mensagem...',
    waiting_since: waitingSince,
    last_msg_wa_id: String(message.wa_id || ''),
    status: 'analyzing',
  });
  broadcast('radar-updated', { radar: pendingRow });

  cancelRadarTimer(tid);
  const delayMs =
    process.env.NODE_ENV === 'test'
      ? 120
      : Math.max(3, Math.min(20, Number(copilot.config.radarDebounceSec) || 8)) * 1000;
  const handle = setTimeout(() => {
    radarTimers.delete(tid);
    runTicketRadarAnalysis(tid, { manual: false }).catch(() => {});
  }, delayMs);
  radarTimers.set(tid, handle);
}

function onRealtimeMediaForRadar(payload) {
  const tid = Number(payload.ticket_id || 0);
  if (!tid || !payload.media_url) return;
  if (!copilot.getPublicState().ready || copilot.config.features.radar === false || copilot.config.features.radarAutoAudio === false) {
    return;
  }
  if (!String(payload.media_mime || '').toLowerCase().startsWith('audio/')) return;
  const ticket = db.getTicketById(tid);
  if (!ticket || (ticket.is_group && copilot.config.features.radarIgnoreGroups !== false)) return;
  const msgs = db.listMessagesByTicket(tid, 3, false).filter((m) => !m.deleted);
  const latest = msgs[msgs.length - 1];
  if (!latest || latest.from_me || latest.wa_id !== payload.wa_id) return;
  // Re-schedule quickly so audio gets pre-transcribed & re-triaged with full transcript
  cancelRadarTimer(tid);
  const handle = setTimeout(() => {
    radarTimers.delete(tid);
    runTicketRadarAnalysis(tid, { manual: false }).catch(() => {});
  }, process.env.NODE_ENV === 'test' ? 120 : 1200);
  radarTimers.set(tid, handle);
}

function broadcastTrayEvent(eventName, payload = {}) {
  for (const res of trayClients) {
    try {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      trayClients.delete(res);
    }
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Arquivo/payload muito grande (limite excedido).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

// Optional env-driven admin bootstrap for headless/automated deploys.
// On desktop installs without env vars, the GUI shows the Guided First-Access Setup screen.
function ensureBootstrapAdmin() {
  if (db.listUsers().length > 0) return;
  const password = String(process.env.WPP_ADMIN_PASSWORD || '').trim();
  if (!password) {
    console.log('[CentralZap] Primeiro acesso: nenhum usuário cadastrado. Abra o painel para criar a conta administrador.');
    return;
  }
  const email = String(process.env.WPP_ADMIN_EMAIL || 'admin@centralzap.local').trim().toLowerCase();
  const name = String(process.env.WPP_ADMIN_NAME || 'Administrador').trim() || 'Administrador';
  db.createUser({ name, email, password, role: 'admin', condo_id: null });
  console.log(`[CentralZap] Usuário admin criado a partir do ambiente (${email}).`);
}

ensureBootstrapAdmin();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const isApi = pathname.startsWith('/api/');

  // Optional HTTPS enforcement when exposed behind a reverse proxy / public host
  if (process.env.FORCE_HTTPS === '1' && !isHttpsRequest(req) && !isLoopbackIp(getRequestIp(req))) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const safeHost = String(req.headers.host || '').replace(/[^a-zA-Z0-9.:[\]-]/g, '');
      if (safeHost) {
        res.writeHead(301, { Location: `https://${safeHost}${req.url}` });
        res.end();
        return;
      }
    }
    return sendJson(res, 426, { error: 'HTTPS obrigatório.' });
  }

  setSecurityHeaders(req, res, { api: isApi });
  if (!checkOriginPolicy(req, res)) return;

  try {
    // --- Public (no auth) ---
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, version: CURRENT_VERSION, pid: process.pid, port: Number(PORT) });
    }

    if (req.method === 'GET' && pathname === '/api/auth/status') {
      return sendJson(res, 200, { needsSetup: db.listUsers().length === 0 });
    }

    if (req.method === 'POST' && pathname === '/api/auth/setup') {
      if (!requireRateLimit(req, res, { windowMs: 15 * 60 * 1000, max: 10, key: 'setup' })) return;
      if (db.listUsers().length > 0) {
        return sendJson(res, 403, { error: 'A configuração inicial já foi concluída. Faça login normalmente.' });
      }
      const body = await readJsonBody(req, 20 * 1024);
      const name = String(body.name || '').trim().slice(0, 80);
      const login = db.normalizeLogin(body.username || body.email);
      const password = String(body.password || '');
      if (!name || !login || !password) return sendJson(res, 400, { error: 'Informe nome, usuário e senha.' });
      if (!db.isValidLogin(login)) {
        return sendJson(res, 400, { error: 'Usuário inválido (3 a 60 caracteres: letras, números, ponto, traço ou _).' });
      }
      if (password.length < 8) return sendJson(res, 400, { error: 'A senha deve ter pelo menos 8 caracteres.' });
      const user = db.createUser({ name, username: login, password, role: 'admin', condo_id: null });
      const token = auth.signToken({ userId: user.id, role: user.role, tv: user.token_version || 1 });
      setAuthCookie(req, res, token);
      return sendJson(res, 201, { user });
    }

    if (req.method === 'POST' && pathname === '/api/auth/login') {
      if (!requireRateLimit(req, res, { windowMs: 15 * 60 * 1000, max: 20, key: 'login' })) return;
      const body = await readJsonBody(req, 20 * 1024);
      const login = db.normalizeLogin(body.username || body.email);
      const password = String(body.password || '');
      if (!login || !password) return sendJson(res, 400, { error: 'Informe usuário e senha.' });

      // Per-account brute-force protection
      const now = Date.now();
      const failKey = `${login}:${getRequestIp(req) || 'unknown'}`;
      let failBucket = loginFailBuckets.get(failKey);
      if (!failBucket || now - failBucket.start > 15 * 60 * 1000) {
        failBucket = { start: now, count: 0 };
      }
      if (failBucket.count >= 10) {
        recordSecurityEvent({
          action: 'auth_bruteforce_blocked',
          req,
          detail: `Bloqueadas tentativas excessivas de login para "${login}" (IP: ${getRequestIp(req)})`,
          alertSupervisor: true,
          throttleKey: `bf:${failKey}`,
        });
        return sendJson(res, 429, { error: 'Muitas tentativas para esta conta. Aguarde 15 minutos.' });
      }

      const user = db.getUserByLogin(login);
      if (!user || !user.active || !auth.verifyPassword(password, user.password_hash)) {
        failBucket.count += 1;
        loginFailBuckets.set(failKey, failBucket);
        recordSecurityEvent({
          action: 'auth_login_failed',
          req,
          detail: `Falha de login para "${login}" (tentativa ${failBucket.count}, IP: ${getRequestIp(req)})`,
          alertSupervisor: failBucket.count >= 5,
        });
        return sendJson(res, 401, { error: 'Usuário ou senha inválidos.' });
      }
      loginFailBuckets.delete(failKey);
      // Seamlessly upgrade legacy PBKDF2 hashes to scrypt on login
      if (!String(user.password_hash || '').startsWith('scrypt:')) {
        try {
          db.updateUserPassword(user.id, password);
        } catch {}
      }
      const freshUser = db.getUserById(user.id);
      const token = auth.signToken({ userId: freshUser.id, role: freshUser.role, tv: freshUser.token_version || 1 });
      setAuthCookie(req, res, token);
      return sendJson(res, 200, { user: freshUser });
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const existing = getAuthUser(req, { allowCookie: true });
      if (existing) {
        try { db.bumpUserTokenVersion(existing.id); } catch {}
        revokeUserSse(existing.id);
      }
      clearAuthCookie(res);
      return sendJson(res, 200, { ok: true });
    }

    // --- Internal desktop app hooks (CentralZap24h.exe / WppToast.exe over loopback with per-run secret) ---
    if (req.method === 'POST' && pathname === '/api/system/shutdown' && hasValidInternalToken(req)) {
      sendJson(res, 200, { ok: true });
      setTimeout(() => shutdown(), 150);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/ui-open-ticket' && hasValidInternalToken(req)) {
      const body = await readJsonBody(req, 8 * 1024);
      const ticketId = Number(body.ticketId || 0);
      if (ticketId) broadcast('open-ticket', { ticketId });
      return sendJson(res, 200, { ok: true, ticketId });
    }

    if (req.method === 'POST' && pathname === '/api/ui-open-update' && hasValidInternalToken(req)) {
      broadcast('open-update-modal', { check: true });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/events' && url.searchParams.get('source') === 'tray' && hasValidInternalToken(req)) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'X-Content-Type-Options': 'nosniff',
      });
      res.flushHeaders?.();
      trayClients.add(res);
      res.write(': tray-connected\n\n');
      req.on('close', () => trayClients.delete(res));
      return;
    }

    // --- Protected static-like resources (media/avatars) ---
    if (req.method === 'GET' && (pathname.startsWith('/media/') || pathname.startsWith('/avatars/'))) {
      const mediaUser = requireAuth(req, res, { allowQueryToken: true, allowCookie: true });
      if (!mediaUser) return;
      const isAvatar = pathname.startsWith('/avatars/');
      const baseDir = isAvatar ? AVATARS_DIR : MEDIA_DIR;
      const safeFile = path.basename(pathname);
      const mediaScope = getUserCondoScope(mediaUser);
      if (!isAvatar && (!db.hasPermission(mediaUser, 'can_view_audit') || mediaScope !== null)) {
        const mediaRows = db.db
          .prepare('SELECT ticket_id, session_name, deleted FROM messages WHERE media_url = ?')
          .all(`/media/${safeFile}`);
        if (!db.hasPermission(mediaUser, 'can_view_audit') && mediaRows.length > 0 && mediaRows.every((r) => r.deleted)) {
          return sendJson(res, 403, { error: 'Mídia restrita à auditoria de supervisores.' });
        }
        if (mediaScope !== null && mediaRows.length > 0) {
          const canSeeAny = mediaRows.some((r) => {
            if (r.ticket_id) return canUserAccessTicket(mediaUser, db.getTicketById(r.ticket_id));
            return canUserAccessSession(mediaUser, r.session_name);
          });
          if (!canSeeAny) {
            recordSecurityEvent({
              action: 'security_access_denied',
              req,
              user: mediaUser,
              detail: `Tentativa de acesso a mídia fora do condomínio: ${safeFile}`,
              throttleKey: `media:${mediaUser.id}:${safeFile}`,
            });
            return sendJson(res, 403, { error: 'Mídia fora do escopo do seu condomínio.' });
          }
        }
      }
      const fullPath = path.join(baseDir, safeFile);
      if (!fs.existsSync(fullPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ error: 'Arquivo não encontrado.' }));
      }
      const ext = path.extname(fullPath).toLowerCase();
      const knownMime = MIME_TYPES[ext];
      const headers = {
        'Content-Type': knownMime || 'application/octet-stream',
        'Cache-Control': 'private, max-age=86400, immutable',
        'X-Content-Type-Options': 'nosniff',
      };
      if (!knownMime) {
        headers['Content-Disposition'] = `attachment; filename="${safeFile.replace(/["\r\n]/g, '_')}"`;
      }
      res.writeHead(200, headers);
      fs.createReadStream(fullPath).pipe(res);
      return;
    }

    // --- Protected API routes ---
    if (pathname.startsWith('/api/')) {
      // Allow token via query ONLY for SSE (EventSource can't send Authorization header)
      const allowQueryToken = req.method === 'GET' && pathname === '/api/events';
      const currentUser = requireAuth(req, res, { allowQueryToken, allowCookie: true });
      if (!currentUser) return;
      const scopeCondoId = getUserCondoScope(currentUser);
      if (pathname !== '/api/events' && !requireRateLimit(req, res, { windowMs: 60 * 1000, max: 300, key: `api:${currentUser.id}` })) {
        return;
      }

      if (req.method === 'POST' && pathname === '/api/system/shutdown') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas administradores.' });
        if (!isLoopbackIp(getRequestIp(req))) return sendJson(res, 403, { error: 'Shutdown permitido apenas localmente.' });
        sendJson(res, 200, { ok: true });
        setTimeout(() => shutdown(), 150);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/ui-state') {
        const body = await readJsonBody(req, 8 * 1024);
        uiFocused = Boolean(body.focused);
        if (body.desktopNotifications !== undefined) {
          desktopNotificationsEnabled = Boolean(body.desktopNotifications);
        }
        return sendJson(res, 200, { ok: true, uiFocused, desktopNotificationsEnabled });
      }

      if (req.method === 'POST' && pathname === '/api/ui-open-ticket') {
        const body = await readJsonBody(req, 8 * 1024);
        const ticketId = Number(body.ticketId || 0);
        if (ticketId) broadcast('open-ticket', { ticketId });
        return sendJson(res, 200, { ok: true, ticketId });
      }

      if (req.method === 'POST' && pathname === '/api/test-notify') {
        showWindowsToast({
          title: 'CentralZap 24h',
          subtitle: 'CentralZap 24h • Balão Desktop Ativo',
          body: 'Quando a janela estiver minimizada, novas mensagens vão aparecer assim aqui no canto!',
          url: `http://127.0.0.1:${PORT}`,
          dataDir: db.DATA_DIR,
          internalToken: INTERNAL_TOKEN,
          force: true,
        });
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && pathname === '/api/auth/me') {
        const fresh = db.getUserById(currentUser.id);
        // Refresh cookie silently so active shifts keep a sliding session
        if (fresh) setAuthCookie(req, res, auth.signToken({ userId: fresh.id, role: fresh.role, tv: fresh.token_version || 1 }));
        return sendJson(res, 200, { user: fresh });
      }

      if (req.method === 'POST' && pathname === '/api/auth/change-password') {
        if (!requireRateLimit(req, res, { windowMs: 15 * 60 * 1000, max: 10, key: 'change-pass' })) return;
        const body = await readJsonBody(req, 20 * 1024);
        const curPass = String(body.currentPassword || '');
        const newPass = String(body.newPassword || '');
        if (!curPass || !newPass) return sendJson(res, 400, { error: 'Informe a senha atual e a nova senha.' });
        if (newPass.length < 8) return sendJson(res, 400, { error: 'A nova senha deve ter pelo menos 8 caracteres.' });
        const fullUser = db.getUserByIdWithHash(currentUser.id);
        if (!fullUser || !auth.verifyPassword(curPass, fullUser.password_hash)) {
          return sendJson(res, 400, { error: 'Senha atual incorreta. Sua senha não foi alterada.' });
        }
        const updatedUser = db.updateUserPassword(currentUser.id, newPass);
        revokeUserSse(currentUser.id);
        const freshToken = auth.signToken({ userId: updatedUser.id, role: updatedUser.role, tv: updatedUser.token_version || 1 });
        setAuthCookie(req, res, freshToken);
        db.createAuditLog({
          action: 'password_change',
          actor_user_id: currentUser.id,
          actor_name: currentUser.name,
          actor_email: currentUser.email,
          actor_role: currentUser.role,
          original_body: `Alterou a própria senha de acesso (${currentUser.email})`,
        });
        return sendJson(res, 200, { ok: true, user: updatedUser });
      }

      // SSE Stream (browser UI)
      if (req.method === 'GET' && pathname === '/api/events') {
        const isTray = url.searchParams.get('source') === 'tray';
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          'X-Content-Type-Options': 'nosniff',
        });
        res.flushHeaders?.();
        if (isTray) {
          trayClients.add(res);
          res.write(': tray-connected\n\n');
          req.on('close', () => trayClients.delete(res));
          return;
        }
        const entry = {
          res,
          userId: currentUser.id,
          role: currentUser.role,
          canViewAudit: db.hasPermission(currentUser, 'can_view_audit'),
          condoId: scopeCondoId,
        };
        sseClients.add(entry);
        const sseSessionConfigs = scopeCondoId !== null
          ? db.listSessionConfigs().filter((c) => Number(c.condo_id || 0) === scopeCondoId)
          : db.listSessionConfigs();
        res.write(
          `event: sessions\ndata: ${JSON.stringify({
            sessions: filterSessionsByScope(wpp.listSessions(), currentUser),
            savedSessions: filterSessionsByScope(wpp.listSavedSessions(), currentUser),
            sessionConfigs: sseSessionConfigs,
          })}\n\n`
        );
        req.on('close', () => {
          sseClients.delete(entry);
          if (sseClients.size === 0) uiFocused = false;
        });
        return;
      }

      // Bootstrap metadata
      if (req.method === 'GET' && pathname === '/api/bootstrap') {
        const isAdmin = currentUser.role === 'admin';
        const canAudit = db.hasPermission(currentUser, 'can_view_audit');
        const canReplies = db.hasPermission(currentUser, 'can_manage_replies');
        const auditDeletions24h = canAudit ? Number(db.listAuditLogs({ days: 1, limit: 10 }).stats?.deletions_24h || 0) : 0;
        const visibleConfigs = scopeCondoId !== null
          ? db.listSessionConfigs().filter((c) => Number(c.condo_id || 0) === scopeCondoId)
          : db.listSessionConfigs();
        const visibleCalls = scopeCondoId !== null
          ? wpp.listActiveCalls().filter((c) => canUserAccessSession(currentUser, c.sessionName))
          : wpp.listActiveCalls();
        return sendJson(res, 200, {
          user: db.getUserById(currentUser.id),
          sessions: filterSessionsByScope(wpp.listSessions(), currentUser),
          savedSessions: filterSessionsByScope(wpp.listSavedSessions(), currentUser),
          sessionConfigs: visibleConfigs,
          users: isAdmin ? db.listUsers() : [],
          condos: db.listCondos(),
          tags: db.listTags(),
          chatBalloons: db.listChatBalloons({ scopeCondoId }),
          boardStages: db.listBoardStages(),
          quickReplies: db.listQuickReplies(),
          autoRules: canReplies ? db.listAutoRules() : [],
          webhooks: isAdmin ? db.listWebhooks() : [],
          auditDeletions24h,
          pinnedNotes: db.listPinnedNotes({ status: 'open', limit: 100, scopeCondoId }),
          updateState: updater.getPublicState(),
          copilotState: copilot.getPublicState(),
          condoRules: db.listCondoRules(),
          radarItems: db.listTicketRadars(300, { scopeCondoId }),
          activeCalls: visibleCalls,
        });
      }

      // Sessions (Celulares / Linhas da Portaria)
      if (req.method === 'GET' && pathname === '/api/sessions') {
        const visibleConfigs = scopeCondoId !== null
          ? db.listSessionConfigs().filter((c) => Number(c.condo_id || 0) === scopeCondoId)
          : db.listSessionConfigs();
        return sendJson(res, 200, {
          sessions: filterSessionsByScope(wpp.listSessions(), currentUser),
          savedSessions: filterSessionsByScope(wpp.listSavedSessions(), currentUser),
          sessionConfigs: visibleConfigs,
        });
      }

      if (req.method === 'POST' && pathname === '/api/sessions') {
        if (!db.hasPermission(currentUser, 'can_manage_sessions')) {
          return sendJson(res, 403, { error: 'Seu perfil não tem permissão para gerenciar contas WhatsApp.' });
        }
        const body = await readJsonBody(req);
        const session = await wpp.startSession(body.name, body);
        return sendJson(res, 201, { session });
      }

      const sessionDeleteMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (req.method === 'DELETE' && sessionDeleteMatch) {
        if (!db.hasPermission(currentUser, 'can_manage_sessions')) {
          return sendJson(res, 403, { error: 'Seu perfil não tem permissão para excluir contas WhatsApp.' });
        }
        const sessionName = decodeURIComponent(sessionDeleteMatch[1]);
        const cfg = db.getSessionConfig(sessionName);
        const deleteHistory = url.searchParams.get('deleteHistory') !== 'false';
        await wpp.deleteSession(sessionName, { deleteHistory });
        db.createAuditLog({
          action: 'session_delete',
          actor_user_id: currentUser.id,
          actor_name: currentUser.name,
          actor_email: currentUser.email,
          actor_role: currentUser.role,
          session_name: sessionName,
          session_label: cfg?.label || sessionName,
          original_body: `Excluiu a conta "${cfg?.label || sessionName}" (histórico apagado: ${deleteHistory ? 'sim' : 'não'})`,
        });
        return sendJson(res, 200, { ok: true });
      }

      const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/([^/]+)$/);
      if (sessionMatch) {
        const sessionName = decodeURIComponent(sessionMatch[1]);
        const action = sessionMatch[2];

        if (req.method === 'POST' && action === 'config') {
          if (!db.hasPermission(currentUser, 'can_manage_sessions')) {
            return sendJson(res, 403, { error: 'Sem permissão para editar contas WhatsApp.' });
          }
          const body = await readJsonBody(req);
          const cfg = db.upsertSessionConfig(sessionName, body);
          wpp.broadcastSessions();
          broadcast('tickets-refresh', { sessionName });
          return sendJson(res, 200, { config: cfg });
        }
        if (req.method === 'POST' && action === 'close') {
          if (!db.hasPermission(currentUser, 'can_manage_sessions')) {
            return sendJson(res, 403, { error: 'Sem permissão para gerenciar contas WhatsApp.' });
          }
          await wpp.closeSession(sessionName);
          return sendJson(res, 200, { ok: true });
        }
        if (req.method === 'POST' && action === 'logout') {
          if (!db.hasPermission(currentUser, 'can_manage_sessions')) {
            return sendJson(res, 403, { error: 'Sem permissão para desconectar contas WhatsApp.' });
          }
          const cfg = db.getSessionConfig(sessionName);
          await wpp.logoutSession(sessionName);
          db.createAuditLog({
            action: 'session_logout',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            session_name: sessionName,
            session_label: cfg?.label || sessionName,
            original_body: `Desconectou o WhatsApp da conta "${cfg?.label || sessionName}"`,
          });
          return sendJson(res, 200, { ok: true });
        }
        if (req.method === 'POST' && action === 'sync') {
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 10, key: `sync:${currentUser.id}` })) return;
          if (!canUserAccessSession(currentUser, sessionName)) {
            recordSecurityEvent({
              action: 'security_access_denied',
              req,
              user: currentUser,
              detail: `Tentativa de sincronizar sessão fora do condomínio: ${sessionName}`,
              throttleKey: `sess:${currentUser.id}:${sessionName}`,
            });
            return sendJson(res, 403, { error: 'Esta conta WhatsApp não pertence ao seu condomínio.' });
          }
          const client = wpp.getClient(sessionName);
          const stats = await wpp.syncInitialChats(sessionName, client);
          return sendJson(res, 200, { ok: true, ...stats });
        }
        if (req.method === 'POST' && action === 'new-chat') {
          if (!db.hasPermission(currentUser, 'can_start_chat')) {
            return sendJson(res, 403, { error: 'Seu perfil não tem permissão para iniciar novas conversas.' });
          }
          if (!canUserAccessSession(currentUser, sessionName)) {
            recordSecurityEvent({
              action: 'security_access_denied',
              req,
              user: currentUser,
              detail: `Tentativa de iniciar conversa em sessão fora do condomínio: ${sessionName}`,
              throttleKey: `newchat:${currentUser.id}:${sessionName}`,
            });
            return sendJson(res, 403, { error: 'Esta conta WhatsApp não pertence ao seu condomínio.' });
          }
          const body = await readJsonBody(req, 32 * 1024);
          const chatId = normalizeRecipient(body.phone);
          if (!chatId) return sendJson(res, 400, { error: 'Informe um número válido com DDI+DDD.' });
          const cfg = db.getSessionConfig(sessionName);
          const { ticket } = db.upsertTicketFromChat({
            sessionName,
            chatId,
            contactName: String(body.name || chatId.split('@')[0]).slice(0, 120),
            isGroup: chatId.endsWith('@g.us'),
            lastMessageText: '',
            lastMessageAt: Date.now(),
            isOutbound: true,
          });
          const patchInit = {};
          if (body.unit_info) patchInit.unit_info = String(body.unit_info).slice(0, 120);
          if (cfg?.condo_id && !ticket.condo_id) patchInit.condo_id = cfg.condo_id;
          if (Object.keys(patchInit).length) {
            db.updateTicket(ticket.id, patchInit);
          }
          if (body.message) {
            await wpp.sendText(sessionName, chatId, String(body.message).slice(0, 4000), null, 'operator', currentUser);
          }
          const fresh = db.getTicketById(ticket.id);
          broadcast('ticket-update', fresh);
          return sendJson(res, 201, { ticket: fresh });
        }
      }

      // Synced WhatsApp Contacts
      if (req.method === 'GET' && pathname === '/api/contacts') {
        const contacts = db.listContacts({
          sessionName: url.searchParams.get('session') || 'all',
          search: url.searchParams.get('search') || '',
          limit: Number(url.searchParams.get('limit') || 1500),
          scopeCondoId,
        });
        return sendJson(res, 200, { contacts });
      }

      if (req.method === 'POST' && pathname === '/api/contacts/open') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 60, key: `copen:${currentUser.id}` })) return;
        const body = await readJsonBody(req, 16 * 1024);
        if (!body.sessionName || !body.chatId) {
          return sendJson(res, 400, { error: 'Informe sessionName e chatId.' });
        }
        if (!canUserAccessSession(currentUser, String(body.sessionName))) {
          recordSecurityEvent({
            action: 'security_access_denied',
            req,
            user: currentUser,
            detail: `Tentativa de abrir contato fora do condomínio: ${String(body.sessionName)}`,
            throttleKey: `copen:${currentUser.id}:${String(body.sessionName)}`,
          });
          return sendJson(res, 403, { error: 'Este contato não pertence ao seu condomínio.' });
        }
        const ticket = db.ensureTicketForContact({
          sessionName: String(body.sessionName),
          chatId: String(body.chatId),
          name: String(body.name || '').slice(0, 120),
          phone: String(body.phone || '').slice(0, 40),
        });
        if (!ticket) return sendJson(res, 400, { error: 'Não foi possível abrir o contato.' });
        broadcast('ticket-update', ticket);
        return sendJson(res, 200, { ticket });
      }

      // Tickets (Chamados de Portaria)
      if (req.method === 'GET' && pathname === '/api/tickets') {
        const tickets = db.listTickets({
          status: url.searchParams.get('status') || 'all',
          sessionName: url.searchParams.get('session') || 'all',
          condoId: url.searchParams.get('condoId') || null,
          scopeCondoId,
          priority: url.searchParams.get('priority') || 'all',
          search: url.searchParams.get('search') || '',
        });
        return sendJson(res, 200, { tickets });
      }

      const ticketMatch = pathname.match(/^\/api\/tickets\/(\d+)(?:\/([^/]+))?$/);
      if (ticketMatch) {
        const ticketId = Number(ticketMatch[1]);
        const sub = ticketMatch[2] || '';
        const ticket = db.getTicketById(ticketId);
        if (!ticket) return sendJson(res, 404, { error: 'Chamado não encontrado.' });
        if (!canUserAccessTicket(currentUser, ticket)) {
          recordSecurityEvent({
            action: 'security_access_denied',
            req,
            user: currentUser,
            detail: `Tentativa de acessar chamado #${ticketId} fora do condomínio do operador.`,
            throttleKey: `tk:${currentUser.id}:${ticketId}`,
          });
          return sendJson(res, 403, { error: 'Este chamado pertence a outro condomínio.' });
        }

        if (req.method === 'PATCH' && !sub) {
          const body = await readJsonBody(req, 32 * 1024);
          const check = validators.sanitizeTicketPatch(body, { scopeCondoId });
          if (!check.ok) {
            return sendJson(res, check.forbidden ? 403 : 400, { error: check.error });
          }
          const updated = db.updateTicket(ticketId, check.patch);
          broadcast('ticket-update', updated);
          wpp.dispatchWebhooks('ticket_update', updated);
          return sendJson(res, 200, { ticket: updated });
        }

        if (req.method === 'GET' && sub === 'messages') {
          const sync = url.searchParams.get('sync') === 'true';
          const canAudit = db.hasPermission(currentUser, 'can_view_audit');
          let messages = db.listMessagesByTicket(ticketId, 80, canAudit);
          wpp.subscribePresence(ticket).catch(() => {}); // lets us show "digitando…" for this contact
          if (sync || messages.length === 0) {
            // Wait only when explicitly syncing or chat has 0 cached messages (now fast because media hydrates async)
            const synced = await wpp.syncTicketMessages(ticket, 25);
            messages = synced.map((m) => db.sanitizeMessageForRole(m, canAudit));
          } else if (messages.length < 5) {
            // Return cached messages immediately and sync older messages in background
            wpp.syncTicketMessages(ticket, 25).then(() => {
              broadcast('messages-synced', { ticket_id: ticketId });
            }).catch(() => {});
          }
          if (ticket.unread_count > 0) {
            const updated = db.updateTicket(ticketId, { unread_count: 0 });
            broadcast('ticket-update', updated);
          }
          const aiCache = db.getAiCacheBatch(messages.map((m) => m.wa_id));
          return sendJson(res, 200, { messages, aiCache });
        }

        if (req.method === 'POST' && sub === 'typing') {
          wpp.sendTypingPulse(ticket.session_name, ticket.chat_id, 5000).catch(() => {});
          return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && sub === 'send-text') {
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 60, key: 'send-text' })) return;
          const body = await readJsonBody(req);
          if (!body.message) return sendJson(res, 400, { error: 'Mensagem vazia.' });
          if (ticket.status === 'waiting') {
            const updated = db.updateTicket(ticketId, {
              status: 'open',
              assigned_user_id: ticket.assigned_user_id || currentUser.id,
            });
            broadcast('ticket-update', updated);
          }
          const sent = await wpp.sendText(ticket.session_name, ticket.chat_id, body.message, body.quotedWaId || null, 'operator', currentUser);
          return sendJson(res, 200, { ok: true, waId: sent?.waId || null });
        }

        if (req.method === 'POST' && sub === 'send-file') {
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: 'send-file' })) return;
          const body = await readJsonBody(req, 35 * 1024 * 1024);
          if (!body.base64 || !body.filename) return sendJson(res, 400, { error: 'Arquivo inválido.' });
          const check = validators.validateUploadedFile({ base64: body.base64, filename: body.filename, isAudio: false });
          if (!check.ok) {
            if (['dangerous_ext', 'dangerous_mime', 'executable_mz', 'executable_elf', 'active_markup', 'magic_mismatch'].includes(check.reason)) {
              recordSecurityEvent({
                action: 'security_upload_blocked',
                req,
                user: currentUser,
                detail: `Upload bloqueado (${check.reason}): "${String(body.filename).slice(0, 80)}"`,
                alertSupervisor: true,
                throttleKey: `upload:${currentUser.id}:${check.reason}`,
              });
            }
            return sendJson(res, 400, { error: check.error });
          }
          await wpp.sendFile(ticket.session_name, ticket.chat_id, body.base64, check.filename, String(body.caption || '').slice(0, 2000), currentUser);
          return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && sub === 'send-audio') {
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: 'send-audio' })) return;
          const body = await readJsonBody(req, 18 * 1024 * 1024);
          if (!body.base64) return sendJson(res, 400, { error: 'Áudio inválido.' });
          const audioName = body.filename || 'audio.ogg';
          const check = validators.validateUploadedFile({ base64: body.base64, filename: audioName, isAudio: true });
          if (!check.ok) {
            if (['dangerous_ext', 'dangerous_mime', 'executable_mz', 'executable_elf', 'active_markup'].includes(check.reason)) {
              recordSecurityEvent({
                action: 'security_upload_blocked',
                req,
                user: currentUser,
                detail: `Upload de áudio bloqueado (${check.reason}): "${String(audioName).slice(0, 80)}"`,
                alertSupervisor: true,
                throttleKey: `upload-a:${currentUser.id}:${check.reason}`,
              });
            }
            return sendJson(res, 400, { error: check.error });
          }
          await wpp.sendPtt(ticket.session_name, ticket.chat_id, body.base64, check.filename, currentUser);
          return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && sub === 'forward') {
          if (!db.hasPermission(currentUser, 'can_forward_messages')) {
            return sendJson(res, 403, { error: 'Seu perfil não tem permissão para encaminhar mensagens.' });
          }
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: 'forward' })) return;
          const body = await readJsonBody(req);
          const waIds = Array.isArray(body.waIds) ? body.waIds.filter(Boolean) : body.waId ? [body.waId] : [];
          const targetIds = Array.isArray(body.targetTicketIds)
            ? body.targetTicketIds.map(Number).filter(Boolean)
            : body.targetTicketId
              ? [Number(body.targetTicketId)]
              : [];
          const targetContacts = Array.isArray(body.targetContacts) ? body.targetContacts : [];
          if (!waIds.length) return sendJson(res, 400, { error: 'Selecione ao menos uma mensagem.' });
          if (!targetIds.length && !targetContacts.length) {
            return sendJson(res, 400, { error: 'Selecione ao menos um destino.' });
          }

          // Deduplicate resolved target tickets across both existing tickets and synced contacts
          const resolvedTargets = new Map();
          for (const tid of targetIds) {
            const target = db.getTicketById(tid);
            if (!target) continue;
            if (!canUserAccessTicket(currentUser, target)) {
              return sendJson(res, 403, { error: 'Destino de encaminhamento fora do seu condomínio.' });
            }
            resolvedTargets.set(target.id, target);
          }
          for (const c of targetContacts) {
            if (!c?.sessionName || !c?.chatId) continue;
            if (!canUserAccessSession(currentUser, String(c.sessionName))) {
              return sendJson(res, 403, { error: 'Contato de destino fora do seu condomínio.' });
            }
            const target = db.ensureTicketForContact({
              sessionName: String(c.sessionName),
              chatId: String(c.chatId),
              name: String(c.name || '').slice(0, 120),
              phone: String(c.phone || '').slice(0, 40),
            });
            if (target) {
              resolvedTargets.set(target.id, target);
              broadcast('ticket-update', target);
            }
          }

          const results = [];
          for (const target of resolvedTargets.values()) {
            const r = await wpp.forwardMessages(ticket.session_name, waIds, target, currentUser);
            results.push({ targetTicketId: target.id, ...r });
          }
          return sendJson(res, 200, { ok: true, results });
        }

        if (req.method === 'POST' && sub === 'react') {
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 60, key: 'react' })) return;
          const body = await readJsonBody(req);
          if (!body.waId) return sendJson(res, 400, { error: 'waId obrigatório.' });
          await wpp.reactToMessage(ticket.session_name, body.waId, body.reaction || '');
          return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && sub === 'delete-msg') {
          if (!db.hasPermission(currentUser, 'can_delete_messages')) {
            return sendJson(res, 403, { error: 'Seu perfil não tem permissão para apagar mensagens.' });
          }
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: 'delete-msg' })) return;
          const body = await readJsonBody(req);
          if (!body.waId) return sendJson(res, 400, { error: 'waId obrigatório.' });
          await wpp.deleteMessage(ticket.session_name, ticket.chat_id, body.waId, {
            forEveryone: Boolean(body.forEveryone),
            actor: currentUser,
          });
          return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && sub === 'tags') {
          const body = await readJsonBody(req);
          const updated = db.setTicketTag(ticketId, Number(body.tagId), body.attach !== false);
          broadcast('ticket-update', updated);
          return sendJson(res, 200, { ticket: updated });
        }

        if (req.method === 'POST' && sub === 'balloons') {
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 60, key: `tk-bl:${currentUser.id}` })) return;
          const body = await readJsonBody(req, 8 * 1024);
          const balloonId = Number(body.balloonId || 0);
          if (!balloonId || !db.getChatBalloonById(balloonId)) {
            return sendJson(res, 404, { error: 'Balão não encontrado.' });
          }
          const updated = db.setTicketBalloon(ticketId, balloonId, body.attach !== false, 'manual');
          broadcast('ticket-update', updated);
          return sendJson(res, 200, { ticket: updated });
        }

        if (req.method === 'GET' && sub === 'notes') {
          return sendJson(res, 200, { notes: db.listNotes(ticketId) });
        }

        if (req.method === 'POST' && sub === 'notes') {
          const body = await readJsonBody(req, 16 * 1024);
          const content = String(body.content || '').trim().slice(0, 2000);
          if (!content) return sendJson(res, 400, { error: 'Nota vazia.' });
          const note = db.createNote({ ticketId, userId: currentUser.id, content });
          return sendJson(res, 201, { note });
        }
      }

      // Users (Operadores / Supervisores — gerenciamento exclusivo de Supervisores)
      if (req.method === 'GET' && pathname === '/api/users') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores.' });
        return sendJson(res, 200, { users: db.listUsers() });
      }
      if (req.method === 'POST' && pathname === '/api/users') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem criar usuários.' });
        const body = await readJsonBody(req);
        const login = db.normalizeLogin(body.username || body.email);
        if (!body.name || !login || !body.password) {
          return sendJson(res, 400, { error: 'Nome, usuário e senha são obrigatórios.' });
        }
        if (String(body.password).length < 8) return sendJson(res, 400, { error: 'A senha deve ter pelo menos 8 caracteres.' });
        if (!db.isValidLogin(login)) {
          return sendJson(res, 400, { error: 'Usuário inválido (3 a 60 caracteres: letras, números, ponto, traço ou _).' });
        }
        if (db.getUserByLogin(login)) return sendJson(res, 400, { error: 'Este usuário já está cadastrado.' });
        const user = db.createUser({
          name: String(body.name).trim().slice(0, 80),
          username: login,
          password: String(body.password),
          role: body.role === 'admin' ? 'admin' : 'operator',
          condo_id: body.condo_id || null,
          permissions: body.permissions || null,
        });
        db.createAuditLog({
          action: 'user_create',
          actor_user_id: currentUser.id,
          actor_name: currentUser.name,
          actor_email: currentUser.email,
          actor_role: currentUser.role,
          original_body: `Criou usuário "${user.name}" (${user.username}) com perfil ${user.role === 'admin' ? 'Supervisor' : 'Operador'}`,
        });
        return sendJson(res, 201, { user });
      }
      const userIdMatch = pathname.match(/^\/api\/users\/(\d+)$/);
      if (req.method === 'PATCH' && userIdMatch) {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem editar privilégios.' });
        const targetId = Number(userIdMatch[1]);
        const existing = db.getUserById(targetId);
        if (!existing) return sendJson(res, 404, { error: 'Usuário não encontrado.' });

        const body = await readJsonBody(req, 30 * 1024);
        if (targetId === currentUser.id) {
          if (body.role !== undefined && body.role !== 'admin') {
            return sendJson(res, 400, { error: 'Você não pode rebaixar o seu próprio perfil de Supervisor.' });
          }
          if (body.active === false) {
            return sendJson(res, 400, { error: 'Você não pode desativar a sua própria conta.' });
          }
        }
        try {
          const updated = db.updateUser(targetId, {
            name: body.name,
            username: body.username !== undefined ? body.username : body.email,
            role: body.role,
            active: body.active,
            condo_id: body.condo_id,
            permissions: body.permissions,
            password: body.password,
          });
          const changes = [];
          if (updated.role !== existing.role) {
            changes.push(`perfil: ${existing.role === 'admin' ? 'Supervisor' : 'Operador'} → ${updated.role === 'admin' ? 'Supervisor' : 'Operador'}`);
          }
          if (updated.active !== existing.active) {
            changes.push(`status: ${updated.active ? 'Ativo' : 'Suspenso'}`);
          }
          if ((updated.condo_id ?? null) !== (existing.condo_id ?? null)) {
            changes.push(`condomínio: ${updated.condo_name || 'Central completa'}`);
          }
          if (updated.name !== existing.name) changes.push(`nome: "${updated.name}"`);
          if (body.password) changes.push('senha redefinida');
          if (body.permissions && updated.role !== 'admin') {
            const permDiff = db.PERMISSION_KEYS.filter((k) => Boolean(existing.permissions?.[k]) !== Boolean(updated.permissions?.[k]));
            if (permDiff.length) changes.push(`privilégios ajustados (${permDiff.join(', ')})`);
          }
          db.createAuditLog({
            action: 'user_update',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            original_body: `Editou conta "${updated.name}" (${updated.email})${changes.length ? ': ' + changes.join(' • ') : ''}`,
          });
          if (body.password) revokeUserSse(updated.id);
          else notifyUserPermissionsChanged(updated);
          return sendJson(res, 200, { user: updated });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }
      if (req.method === 'DELETE' && userIdMatch) {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores.' });
        const targetId = Number(userIdMatch[1]);
        if (targetId === currentUser.id) return sendJson(res, 400, { error: 'Você não pode excluir a si mesmo.' });
        const targetUser = db.getUserById(targetId);
        if (!targetUser) return sendJson(res, 404, { error: 'Usuário não encontrado.' });
        try {
          db.deleteUser(targetId);
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
        notifyUserPermissionsChanged(targetUser, { deleted: true });
        db.createAuditLog({
          action: 'user_delete',
          actor_user_id: currentUser.id,
          actor_name: currentUser.name,
          actor_email: currentUser.email,
          actor_role: currentUser.role,
          original_body: `Excluiu usuário "${targetUser?.name || '#' + targetId}" (${targetUser?.email || ''})`,
        });
        return sendJson(res, 200, { ok: true });
      }

      // Condos & Tags
      if (req.method === 'POST' && pathname === '/api/condos') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas administradores.' });
        const body = await readJsonBody(req, 16 * 1024);
        const name = String(body.name || '').trim().slice(0, 100);
        if (!name) return sendJson(res, 400, { error: 'Informe o nome do condomínio/posto.' });
        return sendJson(res, 201, {
          condo: db.createCondo({
            name,
            address: String(body.address || '').trim().slice(0, 200),
            color: validators.validateHexColor(body.color, '#3b82f6'),
          }),
        });
      }
      if (req.method === 'POST' && pathname === '/api/tags') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas administradores.' });
        const body = await readJsonBody(req, 8 * 1024);
        const name = String(body.name || '').trim().slice(0, 60);
        if (!name) return sendJson(res, 400, { error: 'Informe o nome da etiqueta.' });
        return sendJson(res, 201, {
          tag: db.createTag({
            name,
            color: validators.validateHexColor(body.color, '#22c55e'),
          }),
        });
      }

      // Chat Balloons (Message queues like "📦 Correios")
      if (req.method === 'GET' && pathname === '/api/balloons') {
        return sendJson(res, 200, { balloons: db.listChatBalloons({ scopeCondoId }) });
      }
      if (req.method === 'POST' && pathname === '/api/balloons') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: `bl-create:${currentUser.id}` })) return;
        const body = await readJsonBody(req, 16 * 1024);
        try {
          const balloon = db.createChatBalloon({
            name: body.name,
            icon: body.icon || '📦',
            color: validators.validateHexColor(body.color, '#f59e0b'),
            keywords: body.keywords || '',
            auto_route: body.auto_route !== false,
          });
          db.createAuditLog({
            action: 'balloon_create',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            original_body: `Criou balão "${balloon.icon} ${balloon.name}"${balloon.keywords ? ` (palavras-chave: ${balloon.keywords})` : ''}`,
          });
          broadcast('balloons-updated', {});
          return sendJson(res, 201, { balloon, balloons: db.listChatBalloons({ scopeCondoId }) });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      const balloonMessagesMatch = pathname.match(/^\/api\/balloons\/(\d+)\/(messages|items)$/);
      if (balloonMessagesMatch) {
        const bId = Number(balloonMessagesMatch[1]);
        const subAct = balloonMessagesMatch[2];
        const balloon = db.getChatBalloonById(bId);
        if (!balloon) return sendJson(res, 404, { error: 'Balão não encontrado.' });

        if (req.method === 'GET' && subAct === 'items') {
          const status = url.searchParams.get('status') || 'open';
          const items = db.listBalloonItems({ balloonId: bId, status, scopeCondoId });
          return sendJson(res, 200, { balloon, items });
        }

        if (req.method === 'POST' && subAct === 'messages') {
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 60, key: `bl-addmsg:${currentUser.id}` })) return;
          const body = await readJsonBody(req, 32 * 1024);
          const ticketId = Number(body.ticketId || 0);
          const ticket = ticketId ? db.getTicketById(ticketId) : null;
          if (!ticket) return sendJson(res, 404, { error: 'Conversa não encontrada.' });
          if (!canUserAccessTicket(currentUser, ticket)) {
            recordSecurityEvent({
              action: 'security_access_denied',
              req,
              user: currentUser,
              detail: `Tentativa de enviar mensagem do chamado #${ticketId} fora do condomínio para balão.`,
              throttleKey: `bl-tk:${currentUser.id}:${ticketId}`,
            });
            return sendJson(res, 403, { error: 'Esta conversa pertence a outro condomínio.' });
          }
          const rawIds = Array.isArray(body.waIds)
            ? body.waIds.map((x) => String(x || '').trim()).filter(Boolean)
            : body.waId
              ? [String(body.waId).trim()]
              : [];
          const uniqueIds = Array.from(new Set(rawIds)).slice(0, 50);
          if (!uniqueIds.length) return sendJson(res, 400, { error: 'Selecione ao menos uma mensagem.' });

          const msgs = [];
          for (const wid of uniqueIds) {
            const m = db.getMessageByWaId(wid);
            if (!m || m.deleted) continue;
            if (Number(m.ticket_id) !== Number(ticket.id)) continue;
            msgs.push(m);
          }
          if (!msgs.length) return sendJson(res, 400, { error: 'Nenhuma mensagem válida encontrada para enviar ao balão.' });

          const note = String(body.note || '').trim().slice(0, 500);
          const result = db.addMessagesToBalloon({
            balloonId: bId,
            ticket,
            messages: msgs,
            note,
            addedBy: 'manual',
            actor: currentUser,
          });
          db.createAuditLog({
            action: 'balloon_add_msg',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            session_name: ticket.session_name,
            ticket_id: ticket.id,
            contact_name: ticket.contact_name || ticket.contact_phone,
            original_body: `Direcionou ${msgs.length} mensagem(ns) para o balão "${balloon.icon} ${balloon.name}"`,
          });
          broadcast('balloons-updated', {});
          return sendJson(res, 201, {
            ok: true,
            balloon,
            addedCount: result.addedCount,
            items: result.items,
            balloons: db.listChatBalloons({ scopeCondoId }),
          });
        }
      }

      const balloonItemMatch = pathname.match(/^\/api\/balloon-items\/(\d+)(?:\/(resolve|reopen))?$/);
      if (balloonItemMatch) {
        const itemId = Number(balloonItemMatch[1]);
        const subAct = balloonItemMatch[2] || '';
        const item = db.getBalloonItemById(itemId);
        if (!item) return sendJson(res, 404, { error: 'Mensagem no balão não encontrada.' });
        if (scopeCondoId !== null) {
          const itemTk = item.ticket_id ? db.getTicketById(item.ticket_id) : null;
          const allowed = itemTk ? canUserAccessTicket(currentUser, itemTk) : canUserAccessSession(currentUser, item.session_name);
          if (!allowed) return sendJson(res, 403, { error: 'Mensagem fora do escopo do seu condomínio.' });
        }
        if (req.method === 'POST' && subAct === 'resolve') {
          if (!db.hasPermission(currentUser, 'can_resolve_pins')) {
            return sendJson(res, 403, { error: 'Sem permissão para concluir itens do balão.' });
          }
          const updated = db.resolveBalloonItem(itemId, currentUser);
          broadcast('balloons-updated', {});
          return sendJson(res, 200, { item: updated, balloons: db.listChatBalloons({ scopeCondoId }) });
        }
        if (req.method === 'POST' && subAct === 'reopen') {
          if (!db.hasPermission(currentUser, 'can_resolve_pins')) {
            return sendJson(res, 403, { error: 'Sem permissão para reabrir itens do balão.' });
          }
          const updated = db.reopenBalloonItem(itemId);
          broadcast('balloons-updated', {});
          return sendJson(res, 200, { item: updated, balloons: db.listChatBalloons({ scopeCondoId }) });
        }
        if (req.method === 'DELETE' && !subAct) {
          if (currentUser.role !== 'admin' && !db.hasPermission(currentUser, 'can_resolve_pins') && item.created_by_user_id !== currentUser.id) {
            return sendJson(res, 403, { error: 'Sem permissão para remover esta mensagem do balão.' });
          }
          db.deleteBalloonItem(itemId);
          broadcast('balloons-updated', {});
          return sendJson(res, 200, { ok: true, balloons: db.listChatBalloons({ scopeCondoId }) });
        }
      }

      const balloonIdMatch = pathname.match(/^\/api\/balloons\/(\d+)$/);
      if (balloonIdMatch) {
        const bId = Number(balloonIdMatch[1]);
        if (req.method === 'PATCH') {
          if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: `bl-edit:${currentUser.id}` })) return;
          const body = await readJsonBody(req, 16 * 1024);
          try {
            const balloon = db.updateChatBalloon(bId, {
              name: body.name,
              icon: body.icon,
              color: body.color !== undefined ? validators.validateHexColor(body.color, '#f59e0b') : undefined,
              keywords: body.keywords,
              auto_route: body.auto_route,
            });
            if (!balloon) return sendJson(res, 404, { error: 'Balão não encontrado.' });
            broadcast('balloons-updated', {});
            return sendJson(res, 200, { balloon, balloons: db.listChatBalloons({ scopeCondoId }) });
          } catch (err) {
            return sendJson(res, 400, { error: safeErrorMessage(err) });
          }
        }
        if (req.method === 'DELETE') {
          if (currentUser.role !== 'admin' && !db.hasPermission(currentUser, 'can_manage_replies')) {
            return sendJson(res, 403, { error: 'Apenas supervisores ou perfis autorizados podem excluir balões.' });
          }
          const existing = db.getChatBalloonById(bId);
          if (!existing) return sendJson(res, 404, { error: 'Balão não encontrado.' });
          db.deleteChatBalloon(bId);
          db.createAuditLog({
            action: 'balloon_delete',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            original_body: `Removeu balão "${existing.icon} ${existing.name}"`,
          });
          broadcast('balloons-updated', {});
          return sendJson(res, 200, { ok: true, balloons: db.listChatBalloons({ scopeCondoId }) });
        }
      }

      // Auto Rules (Mensagens Automáticas — exige can_manage_replies)
      if (req.method === 'GET' && pathname === '/api/auto-rules') {
        if (!db.hasPermission(currentUser, 'can_manage_replies')) {
          return sendJson(res, 403, { error: 'Sem permissão para gerenciar respostas automáticas.' });
        }
        return sendJson(res, 200, { autoRules: db.listAutoRules() });
      }
      if (req.method === 'POST' && pathname === '/api/auto-rules') {
        if (!db.hasPermission(currentUser, 'can_manage_replies')) {
          return sendJson(res, 403, { error: 'Sem permissão para criar regras automáticas.' });
        }
        const body = await readJsonBody(req, 32 * 1024);
        const check = validators.sanitizeAutoRulePatch(body, { partial: false });
        if (!check.ok) return sendJson(res, 400, { error: check.error });
        return sendJson(res, 201, { autoRule: db.createAutoRule(check.patch) });
      }
      const ruleMatch = pathname.match(/^\/api\/auto-rules\/(\d+)$/);
      if (ruleMatch) {
        if (!db.hasPermission(currentUser, 'can_manage_replies')) {
          return sendJson(res, 403, { error: 'Sem permissão para gerenciar regras automáticas.' });
        }
        const id = Number(ruleMatch[1]);
        if (req.method === 'PATCH') {
          const body = await readJsonBody(req, 32 * 1024);
          const check = validators.sanitizeAutoRulePatch(body, { partial: true });
          if (!check.ok) return sendJson(res, 400, { error: check.error });
          return sendJson(res, 200, { autoRule: db.updateAutoRule(id, check.patch) });
        }
        if (req.method === 'DELETE') {
          db.deleteAutoRule(id);
          return sendJson(res, 200, { ok: true });
        }
      }

      // Quick replies
      if (req.method === 'GET' && pathname === '/api/quick-replies') {
        return sendJson(res, 200, { quickReplies: db.listQuickReplies() });
      }
      if (req.method === 'POST' && pathname === '/api/quick-replies') {
        if (!db.hasPermission(currentUser, 'can_manage_replies')) {
          return sendJson(res, 403, { error: 'Sem permissão para criar respostas rápidas.' });
        }
        const body = await readJsonBody(req, 32 * 1024);
        const shortcut = String(body.shortcut || '').trim().slice(0, 40);
        const content = String(body.content || '').trim().slice(0, 4000);
        if (!shortcut || !content) return sendJson(res, 400, { error: 'Informe atalho e texto.' });
        const title = String(body.title || shortcut).trim().slice(0, 80);
        return sendJson(res, 201, { quickReply: db.createQuickReply({ shortcut, title, content }) });
      }
      const qrDel = pathname.match(/^\/api\/quick-replies\/(\d+)$/);
      if (req.method === 'DELETE' && qrDel) {
        if (!db.hasPermission(currentUser, 'can_manage_replies')) {
          return sendJson(res, 403, { error: 'Sem permissão para excluir respostas rápidas.' });
        }
        db.deleteQuickReply(Number(qrDel[1]));
        return sendJson(res, 200, { ok: true });
      }

      // Webhooks (admin only)
      if (req.method === 'POST' && pathname === '/api/webhooks') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas administradores.' });
        const body = await readJsonBody(req);
        if (!body.name || !body.url) return sendJson(res, 400, { error: 'Informe nome e URL.' });
        const check = validateWebhookUrl(body.url);
        if (!check.ok) return sendJson(res, 400, { error: check.error });
        const events = String(body.events || 'message,ticket_update').slice(0, 200);
        return sendJson(res, 201, { webhook: db.createWebhook({ name: String(body.name).slice(0, 80), url: check.url, events }) });
      }
      const whDel = pathname.match(/^\/api\/webhooks\/(\d+)$/);
      if (req.method === 'DELETE' && whDel) {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas administradores.' });
        db.deleteWebhook(Number(whDel[1]));
        return sendJson(res, 200, { ok: true });
      }

      // Audit Logs (Supervisor ou Operador com permissão can_view_audit)
      if (req.method === 'GET' && pathname === '/api/pins') {
        const status = url.searchParams.get('status') || 'open';
        const limit = Number(url.searchParams.get('limit') || 100);
        return sendJson(res, 200, { pins: db.listPinnedNotes({ status, limit, scopeCondoId }) });
      }

      if (req.method === 'POST' && pathname === '/api/pins') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 40, key: `pins:${currentUser.id}` })) return;
        const body = await readJsonBody(req, 64 * 1024);
        const primaryTicketId = body.ticketId ? Number(body.ticketId) : null;
        const appendToPinId = body.appendToPinId ? Number(body.appendToPinId) : null;
        const rawWaIds = Array.isArray(body.waIds)
          ? body.waIds.map((x) => String(x || '').trim()).filter(Boolean)
          : body.waId
            ? [String(body.waId).trim()]
            : [];
        const uniqueWaIds = Array.from(new Set(rawWaIds)).slice(0, 50);
        const note = String(body.note || '').trim().slice(0, 500);
        const priority = body.priority || 'normal';
        const groupMode = body.groupMode === 'separate' ? 'separate' : 'single';
        const customTitle = String(body.contactName || '').trim().slice(0, 120);
        const customPreview = String(body.messagePreview || '').trim().slice(0, 800);

        const formatMsgPreview = (msg) => {
          const fallbackMedia =
            msg.type === 'ptt' || msg.type === 'audio' || String(msg.media_mime || '').startsWith('audio/')
              ? '🎤 Áudio'
              : msg.type === 'image' || String(msg.media_mime || '').startsWith('image/')
                ? '📷 Foto'
                : msg.type === 'video' || String(msg.media_mime || '').startsWith('video/')
                  ? '🎥 Vídeo'
                  : msg.media_filename
                    ? `📄 ${msg.media_filename}`
                    : '[Mensagem]';
          return String(msg.body || '').trim() || fallbackMedia;
        };

        // Deduplicated list of selected ticket IDs (primaryTicketId first if provided)
        const rawIds = [];
        if (primaryTicketId) rawIds.push(primaryTicketId);
        if (Array.isArray(body.ticketIds)) {
          for (const id of body.ticketIds) {
            const n = Number(id);
            if (n > 0 && !rawIds.includes(n)) rawIds.push(n);
          }
        }
        const selectedTicketIds = rawIds.slice(0, 30);

        const resolvedTickets = [];
        for (const tid of selectedTicketIds) {
          const tk = db.getTicketById(tid);
          if (!tk) continue;
          if (!canUserAccessTicket(currentUser, tk)) {
            return sendJson(res, 403, { error: 'Não é permitido fixar conversa de outro condomínio.' });
          }
          const cfg = db.getSessionConfig(tk.session_name);
          resolvedTickets.push({
            ticket: tk,
            session_name: tk.session_name || '',
            session_label: cfg?.label || tk.session_label || tk.session_name || '',
            contact_name: tk.contact_name || tk.contact_phone || 'Contato',
            contact_phone: tk.contact_phone || '',
            preview: String(tk.last_message_text || '').trim() || 'Conversa vinculada',
          });
        }

        if (primaryTicketId && !resolvedTickets.some((x) => x.ticket.id === primaryTicketId)) {
          return sendJson(res, 404, { error: 'Conversa não encontrada.' });
        }

        // Resolve 1 or more selected WhatsApp messages for primaryTicketId in exact chronological order
        const primaryMsgs = [];
        if (primaryTicketId && uniqueWaIds.length) {
          for (const wid of uniqueWaIds) {
            const msg = db.getMessageByWaId(wid);
            if (!msg || msg.deleted) continue;
            primaryMsgs.push(msg);
          }
          primaryMsgs.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
          if (!primaryMsgs.length) {
            return sendJson(res, 400, { error: 'Nenhuma mensagem válida selecionada para fixar.' });
          }
        }
        const firstMsg = primaryMsgs[0] || null;

        // Build rich linked items list (preserving exact selected messages + contacts + any extra chats!)
        const buildLinkedItems = () => {
          const items = [];
          for (const rt of resolvedTickets) {
            if (primaryMsgs.length && rt.ticket.id === primaryTicketId) {
              for (const msg of primaryMsgs) {
                items.push({
                  item_id: `msg:${msg.wa_id}`,
                  ticket_id: rt.ticket.id,
                  wa_id: msg.wa_id,
                  session_name: rt.session_name,
                  session_label: rt.session_label,
                  contact_name: rt.contact_name,
                  contact_phone: rt.contact_phone,
                  message_type: msg.type || 'chat',
                  preview: formatMsgPreview(msg),
                  media_url: msg.media_url || null,
                  media_mime: msg.media_mime || null,
                  media_filename: msg.media_filename || null,
                  timestamp: Number(msg.timestamp || 0),
                  from_me: Boolean(msg.from_me),
                  sender_name: String(msg.sender_name || ''),
                  done: false,
                });
              }
            } else {
              items.push({
                item_id: `tk:${rt.ticket.id}`,
                ticket_id: rt.ticket.id,
                wa_id: '',
                session_name: rt.session_name,
                session_label: rt.session_label,
                contact_name: rt.contact_name,
                contact_phone: rt.contact_phone,
                message_type: 'chat',
                preview: rt.preview,
                media_url: null,
                media_mime: null,
                media_filename: null,
                timestamp: Number(rt.ticket.last_message_at || 0),
                from_me: false,
                sender_name: '',
                done: false,
              });
            }
          }
          return items;
        };

        // MODE 0: Append selected messages / conversations into an EXISTING open balloon!
        if (appendToPinId) {
          const targetPin = db.getPinnedNoteById(appendToPinId);
          if (!targetPin) return sendJson(res, 404, { error: 'Balão de destino não encontrado.' });
          const newItems = buildLinkedItems();
          if (!newItems.length) {
            return sendJson(res, 400, { error: 'Selecione ao menos uma mensagem ou conversa para adicionar ao balão.' });
          }
          const result = db.appendItemsToPin(appendToPinId, newItems, { note, priority, actor: currentUser });
          broadcast('pin-updated', { pin: result.pin, updated: true });
          db.createAuditLog({
            action: 'pin_append',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            session_name: newItems[0]?.session_name || targetPin.session_name,
            session_label: newItems[0]?.session_label || targetPin.session_label,
            ticket_id: newItems[0]?.ticket_id || targetPin.ticket_id,
            contact_name: newItems[0]?.contact_name || targetPin.contact_name,
            wa_id: newItems[0]?.wa_id || '',
            original_body: `Adicionou ${result.addedCount} item(ns) de ${newItems[0]?.contact_name || 'conversa'} ao balão "${result.pin.contact_name}"${note ? ` — Obs: ${note}` : ''}`,
          });
          return sendJson(res, 200, {
            pin: result.pin,
            pins: [result.pin],
            updated: true,
            appended: true,
            addedCount: result.addedCount,
            count: 1,
          });
        }

        // MODE A: Create 1 separate balloon per selected conversation
        if (groupMode === 'separate' && resolvedTickets.length > 1) {
          const createdPins = [];
          for (const rt of resolvedTickets) {
            const isPrimary = primaryMsgs.length > 0 && rt.ticket.id === primaryTicketId;
            const rtMsgs = isPrimary ? primaryMsgs : [];
            const previewText = rtMsgs.length
              ? rtMsgs.length === 1
                ? formatMsgPreview(rtMsgs[0])
                : `${rtMsgs.length} mensagens: ${formatMsgPreview(rtMsgs[0])}`
              : customPreview || rt.preview;
            const linked = rtMsgs.length
              ? rtMsgs.map((msg) => ({
                  item_id: `msg:${msg.wa_id}`,
                  ticket_id: rt.ticket.id,
                  wa_id: msg.wa_id,
                  session_name: rt.session_name,
                  session_label: rt.session_label,
                  contact_name: rt.contact_name,
                  contact_phone: rt.contact_phone,
                  message_type: msg.type || 'chat',
                  preview: formatMsgPreview(msg),
                  media_url: msg.media_url || null,
                  media_mime: msg.media_mime || null,
                  media_filename: msg.media_filename || null,
                  timestamp: Number(msg.timestamp || 0),
                  from_me: Boolean(msg.from_me),
                  sender_name: String(msg.sender_name || ''),
                  done: false,
                }))
              : [
                  {
                    item_id: `tk:${rt.ticket.id}`,
                    ticket_id: rt.ticket.id,
                    wa_id: '',
                    session_name: rt.session_name,
                    session_label: rt.session_label,
                    contact_name: rt.contact_name,
                    contact_phone: rt.contact_phone,
                    message_type: 'chat',
                    preview: previewText,
                    done: false,
                  },
                ];
            const { pin, updated } = db.createPinnedNote({
              ticket_id: rt.ticket.id,
              wa_id: rtMsgs.length === 1 ? rtMsgs[0].wa_id : '',
              session_name: rt.session_name,
              session_label: rt.session_label,
              contact_name: rt.contact_name,
              contact_phone: rt.contact_phone,
              message_type: rtMsgs[0]?.type || 'chat',
              message_preview: previewText,
              media_url: rtMsgs.length === 1 ? rtMsgs[0].media_url || null : null,
              media_mime: rtMsgs.length === 1 ? rtMsgs[0].media_mime || null : null,
              media_filename: rtMsgs.length === 1 ? rtMsgs[0].media_filename || null : null,
              note,
              priority,
              linked_tickets: linked,
              actor: currentUser,
            });
            createdPins.push(pin);
            broadcast('pin-updated', { pin, updated });
            db.createAuditLog({
              action: 'pin_create',
              actor_user_id: currentUser.id,
              actor_name: currentUser.name,
              actor_email: currentUser.email,
              actor_role: currentUser.role,
              session_name: pin.session_name,
              session_label: pin.session_label,
              ticket_id: pin.ticket_id,
              contact_name: pin.contact_name,
              contact_phone: pin.contact_phone,
              wa_id: pin.wa_id,
              message_type: pin.message_type,
              original_body: `${pin.message_preview}${pin.note ? ` — Obs: ${pin.note}` : ''}`,
              original_media_url: pin.media_url,
              original_media_mime: pin.media_mime,
              original_media_filename: pin.media_filename,
            });
          }
          return sendJson(res, 201, { pin: createdPins[0], pins: createdPins, count: createdPins.length });
        }

        // MODE B: Single balloon (0, 1, or N linked conversations / selected messages)
        const linkedItems = buildLinkedItems();

        let payload = {
          ticket_id: null,
          wa_id: '',
          session_name: '',
          session_label: '',
          contact_name: customTitle || 'Recado de Plantão',
          contact_phone: '',
          message_type: 'note',
          message_preview: customPreview,
          media_url: null,
          media_mime: null,
          media_filename: null,
          note,
          priority,
          linked_tickets: linkedItems,
          actor: currentUser,
        };

        if (resolvedTickets.length === 1) {
          const rt = resolvedTickets[0];
          payload.ticket_id = rt.ticket.id;
          payload.session_name = rt.session_name;
          payload.session_label = rt.session_label;
          payload.contact_name = customTitle || rt.contact_name;
          payload.contact_phone = rt.contact_phone;
          payload.message_type = firstMsg ? firstMsg.type || 'chat' : 'chat';
          payload.wa_id = primaryMsgs.length === 1 ? firstMsg.wa_id : '';
          payload.media_url = primaryMsgs.length === 1 ? firstMsg.media_url || null : null;
          payload.media_mime = primaryMsgs.length === 1 ? firstMsg.media_mime || null : null;
          payload.media_filename = primaryMsgs.length === 1 ? firstMsg.media_filename || null : null;
          payload.message_preview =
            customPreview ||
            (primaryMsgs.length > 1
              ? `${primaryMsgs.length} mensagens selecionadas: ${formatMsgPreview(firstMsg)}`
              : firstMsg
                ? formatMsgPreview(firstMsg)
                : rt.preview);
        } else if (resolvedTickets.length > 1) {
          const first = resolvedTickets[0];
          const namesShort = resolvedTickets
            .slice(0, 2)
            .map((x) => x.contact_name)
            .join(', ');
          const extra = resolvedTickets.length > 2 ? ` +${resolvedTickets.length - 2}` : '';
          payload.ticket_id = first.ticket.id;
          payload.session_name = first.session_name;
          payload.session_label =
            new Set(resolvedTickets.map((x) => x.session_label)).size === 1
              ? first.session_label
              : `${resolvedTickets.length} conversas`;
          payload.contact_name = customTitle || `${resolvedTickets.length} conversas (${namesShort}${extra})`;
          payload.contact_phone = '';
          payload.message_type = firstMsg ? firstMsg.type || 'chat' : 'group_pin';
          payload.wa_id = '';
          payload.media_url = primaryMsgs.length === 1 ? firstMsg.media_url || null : null;
          payload.media_mime = primaryMsgs.length === 1 ? firstMsg.media_mime || null : null;
          payload.media_filename = primaryMsgs.length === 1 ? firstMsg.media_filename || null : null;
          payload.message_preview =
            customPreview ||
            (firstMsg
              ? formatMsgPreview(firstMsg)
              : `Conversas vinculadas (${resolvedTickets.length}): ${resolvedTickets.map((x) => x.contact_name).join(' • ')}`);
        }

        if (!payload.message_preview && !payload.note) {
          return sendJson(res, 400, { error: 'Selecione ao menos uma conversa ou escreva um recado para salvar no topo.' });
        }
        if (!payload.message_preview) payload.message_preview = payload.note;

        const { pin, updated } = db.createPinnedNote(payload);
        broadcast('pin-updated', { pin, updated });
        db.createAuditLog({
          action: 'pin_create',
          actor_user_id: currentUser.id,
          actor_name: currentUser.name,
          actor_email: currentUser.email,
          actor_role: currentUser.role,
          session_name: pin.session_name,
          session_label: pin.session_label,
          ticket_id: pin.ticket_id,
          contact_name: pin.contact_name,
          contact_phone: pin.contact_phone,
          wa_id: pin.wa_id,
          message_type: pin.message_type,
          original_body: `${pin.message_preview}${pin.note ? ` — Obs: ${pin.note}` : ''}`,
          original_media_url: pin.media_url,
          original_media_mime: pin.media_mime,
          original_media_filename: pin.media_filename,
        });
        return sendJson(res, updated ? 200 : 201, { pin, pins: [pin], updated, count: 1 });
      }

      const pinActionMatch = pathname.match(/^\/api\/pins\/(\d+)(?:\/(resolve|reopen|toggle-ticket))?$/);
      if (pinActionMatch) {
        const pinId = Number(pinActionMatch[1]);
        const subAction = pinActionMatch[2] || '';
        const existingPin = db.getPinnedNoteById(pinId);
        if (!existingPin) return sendJson(res, 404, { error: 'Balão de plantão não encontrado.' });
        if (scopeCondoId !== null && (existingPin.ticket_id || existingPin.session_name)) {
          const pinTk = existingPin.ticket_id ? db.getTicketById(existingPin.ticket_id) : null;
          const allowed = pinTk ? canUserAccessTicket(currentUser, pinTk) : canUserAccessSession(currentUser, existingPin.session_name);
          if (!allowed) return sendJson(res, 403, { error: 'Balão fora do escopo do seu condomínio.' });
        }

        if (req.method === 'POST' && subAction === 'toggle-ticket') {
          if (!db.hasPermission(currentUser, 'can_resolve_pins')) {
            return sendJson(res, 403, { error: 'Seu perfil não tem permissão para marcar itens do plantão.' });
          }
          const body = await readJsonBody(req, 8 * 1024);
          const itemId = String(body.itemId || '').trim();
          const tid = Number(body.ticketId || 0);
          if (!itemId && !tid) return sendJson(res, 400, { error: 'itemId ou ticketId obrigatório.' });
          const pin = db.togglePinnedTicketDone(pinId, { itemId, ticketId: tid }, currentUser);
          broadcast('pin-updated', { pin });
          return sendJson(res, 200, { pin });
        }

        if (req.method === 'POST' && subAction === 'resolve') {
          if (!db.hasPermission(currentUser, 'can_resolve_pins')) {
            return sendJson(res, 403, { error: 'Seu perfil não tem permissão para concluir balões de plantão.' });
          }
          const pin = db.resolvePinnedNote(pinId, currentUser);
          broadcast('pin-updated', { pin });
          db.createAuditLog({
            action: 'pin_resolve',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            session_name: pin.session_name,
            session_label: pin.session_label,
            ticket_id: pin.ticket_id,
            contact_name: pin.contact_name,
            contact_phone: pin.contact_phone,
            wa_id: pin.wa_id,
            original_body: `Concluiu pendência de ${pin.contact_name}: ${pin.message_preview}${pin.note ? ` (Obs: ${pin.note})` : ''}`,
          });
          return sendJson(res, 200, { pin });
        }

        if (req.method === 'POST' && subAction === 'reopen') {
          if (!db.hasPermission(currentUser, 'can_resolve_pins') && currentUser.role !== 'admin') {
            return sendJson(res, 403, { error: 'Sem permissão para reabrir balões de plantão.' });
          }
          const pin = db.reopenPinnedNote(pinId);
          broadcast('pin-updated', { pin });
          db.createAuditLog({
            action: 'pin_reopen',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            session_name: pin.session_name,
            session_label: pin.session_label,
            ticket_id: pin.ticket_id,
            contact_name: pin.contact_name,
            contact_phone: pin.contact_phone,
            wa_id: pin.wa_id,
            original_body: `Reabriu pendência de ${pin.contact_name}: ${pin.message_preview}`,
          });
          return sendJson(res, 200, { pin });
        }

        if (req.method === 'DELETE' && !subAction) {
          if (currentUser.role !== 'admin' && existingPin.created_by_user_id !== currentUser.id) {
            return sendJson(res, 403, { error: 'Apenas o supervisor ou quem criou pode excluir este balão.' });
          }
          db.deletePinnedNote(pinId);
          broadcast('pin-deleted', { id: pinId });
          db.createAuditLog({
            action: 'pin_delete',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            session_name: existingPin.session_name,
            session_label: existingPin.session_label,
            ticket_id: existingPin.ticket_id,
            contact_name: existingPin.contact_name,
            contact_phone: existingPin.contact_phone,
            wa_id: existingPin.wa_id,
            original_body: `Removeu balão de plantão (${existingPin.contact_name}): ${existingPin.message_preview}`,
          });
          return sendJson(res, 200, { ok: true });
        }
      }

      if (req.method === 'GET' && pathname === '/api/audit-logs') {
        if (!db.hasPermission(currentUser, 'can_view_audit')) {
          return sendJson(res, 403, { error: 'Acesso restrito a perfis com permissão de auditoria.' });
        }
        const result = db.listAuditLogs({
          action: url.searchParams.get('action') || 'deletions',
          actorUserId: url.searchParams.get('actorUserId') || null,
          sessionName: url.searchParams.get('sessionName') || 'all',
          search: url.searchParams.get('search') || '',
          days: Number(url.searchParams.get('days') ?? 30),
          limit: Number(url.searchParams.get('limit') || 200),
        });
        return sendJson(res, 200, {
          ...result,
          users: db.listUsers(),
          sessions: db.listSessionConfigs(),
        });
      }

      const auditDelMatch = pathname.match(/^\/api\/audit-logs\/(\d+)$/);
      if (req.method === 'DELETE' && auditDelMatch) {
        if (currentUser.role !== 'admin') {
          return sendJson(res, 403, { error: 'Apenas supervisores podem excluir registros da auditoria.' });
        }
        const auditId = Number(auditDelMatch[1]);
        const purgeChat = url.searchParams.get('purgeChat') !== 'false';
        const outcome = db.deleteAuditLog(auditId, { purgeChat });
        if (!outcome) return sendJson(res, 404, { error: 'Registro de auditoria não encontrado.' });

        if (outcome.orphanMediaUrl) {
          try {
            const orphanPath = path.join(MEDIA_DIR, path.basename(outcome.orphanMediaUrl));
            if (fs.existsSync(orphanPath)) fs.unlinkSync(orphanPath);
          } catch {}
        }
        if (outcome.purgedWaId) {
          broadcast('audit-purged', { auditId, wa_id: outcome.purgedWaId });
        }
        return sendJson(res, 200, { ok: true, id: auditId, purgedWaId: outcome.purgedWaId });
      }

      if (req.method === 'GET' && pathname === '/api/audit-logs/export') {
        if (!db.hasPermission(currentUser, 'can_view_audit')) {
          return sendJson(res, 403, { error: 'Acesso restrito a perfis com permissão de auditoria.' });
        }
        const { logs } = db.listAuditLogs({
          action: url.searchParams.get('action') || 'all',
          actorUserId: url.searchParams.get('actorUserId') || null,
          sessionName: url.searchParams.get('sessionName') || 'all',
          search: url.searchParams.get('search') || '',
          days: Number(url.searchParams.get('days') ?? 30),
          limit: 500,
        });
        const header = [
          'Data/Hora',
          'Ação',
          'Escopo',
          'Responsável',
          'Usuário',
          'Perfil',
          'Conta WhatsApp',
          'Contato',
          'Telefone',
          'Enviado Por',
          'Tipo',
          'Conteúdo Original',
          'Arquivo/Mídia',
        ];
        const lines = [header.map(csvCell).join(';')];
        for (const r of logs) {
          const dt = r.created_at
            ? new Date(r.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' })
            : '';
          const scopeLabel =
            r.delete_scope === 'everyone'
              ? 'Para todos'
              : r.delete_scope === 'me'
                ? 'Para mim'
                : r.delete_scope === 'remote'
                  ? 'WhatsApp externo'
                  : '';
          const roleLabel =
            r.actor_role === 'admin'
              ? 'Supervisor'
              : r.actor_role === 'operator'
                ? 'Operador'
                : r.actor_role || '';
          lines.push(
            [
              dt,
              formatAuditActionLabel(r.action),
              scopeLabel,
              r.actor_name,
              r.actor_email,
              roleLabel,
              r.session_label || r.session_name,
              r.contact_name,
              r.contact_phone,
              r.original_sender_name,
              r.message_type,
              r.original_body,
              r.original_media_filename || r.original_media_url || '',
            ]
              .map(csvCell)
              .join(';')
          );
        }
        const stamp = new Date().toISOString().slice(0, 10);
        const csv = '\uFEFF' + lines.join('\r\n');
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="auditoria-centralzap-${stamp}.csv"`,
          'Cache-Control': 'no-store',
        });
        res.end(csv);
        return;
      }

      // Copiloto Interno de IA (R$ 0/mês — Gemini Free + Groq Free + Manual dos Condomínios)
      if (req.method === 'GET' && pathname === '/api/copilot/status') {
        return sendJson(res, 200, {
          copilot: copilot.getPublicState(),
          condoRules: db.listCondoRules(),
        });
      }

      if (req.method === 'POST' && pathname === '/api/copilot/config') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem configurar o Copiloto IA.' });
        const body = await readJsonBody(req, 24 * 1024);
        try {
          const stateOut = copilot.saveConfig(body);
          broadcast('copilot-updated', stateOut);
          return sendJson(res, 200, { copilot: stateOut });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'POST' && pathname === '/api/copilot/test') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem testar a conexão IA.' });
        try {
          const result = await copilot.testConnection();
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'GET' && pathname === '/api/condo-rules') {
        return sendJson(res, 200, { condoRules: db.listCondoRules() });
      }
      if (req.method === 'POST' && pathname === '/api/condo-rules') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem editar regras dos condomínios.' });
        const body = await readJsonBody(req, 32 * 1024);
        try {
          const rule = db.upsertCondoRule({
            id: body.id || null,
            name: body.name,
            keywords: body.keywords,
            rules_text: body.rules_text,
            updated_by: currentUser.name,
          });
          const allRules = db.listCondoRules();
          broadcast('condo-rules-updated', { condoRules: allRules });
          return sendJson(res, 200, { rule, condoRules: allRules });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }
      const condoRuleDel = pathname.match(/^\/api\/condo-rules\/(\d+)$/);
      if (req.method === 'DELETE' && condoRuleDel) {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem remover regras dos condomínios.' });
        db.deleteCondoRule(Number(condoRuleDel[1]));
        const allRules = db.listCondoRules();
        broadcast('condo-rules-updated', { condoRules: allRules });
        return sendJson(res, 200, { ok: true, condoRules: allRules });
      }

      if (req.method === 'POST' && pathname === '/api/copilot/transcribe') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 20, key: 'ai-transcribe' })) return;
        const body = await readJsonBody(req, 16 * 1024);
        const waId = String(body.waId || '').trim();
        if (!waId) return sendJson(res, 400, { error: 'Informe waId do áudio.' });
        const msg = db.getMessageByWaId(waId);
        if (!msg) return sendJson(res, 404, { error: 'Mensagem de áudio não encontrada.' });
        if (msg.deleted && !db.hasPermission(currentUser, 'can_view_audit')) {
          return sendJson(res, 403, { error: 'Áudio restrito.' });
        }
        if (!msg.media_url) return sendJson(res, 400, { error: 'O arquivo de áudio ainda não foi baixado. Sincronize a conversa e tente novamente.' });
        const tk = msg.ticket_id ? db.getTicketById(msg.ticket_id) : null;
        if (tk && !canUserAccessTicket(currentUser, tk)) {
          return sendJson(res, 403, { error: 'Este áudio pertence a outro condomínio.' });
        }
        try {
          const result = await copilot.transcribeAudio({
            waId: msg.wa_id,
            mediaUrl: msg.media_url,
            mediaMime: msg.media_mime,
            contactName: tk?.contact_name || msg.sender_name || 'Contato',
          });
          return sendJson(res, 200, { result });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'POST' && pathname === '/api/copilot/read-photo') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 15, key: 'ai-photo' })) return;
        const body = await readJsonBody(req, 16 * 1024);
        const waId = String(body.waId || '').trim();
        if (!waId) return sendJson(res, 400, { error: 'Informe waId da foto.' });
        const msg = db.getMessageByWaId(waId);
        if (!msg) return sendJson(res, 404, { error: 'Foto não encontrada.' });
        if (msg.deleted && !db.hasPermission(currentUser, 'can_view_audit')) {
          return sendJson(res, 403, { error: 'Foto restrita.' });
        }
        if (!msg.media_url) return sendJson(res, 400, { error: 'Arquivo de imagem ainda não disponível.' });
        const tk = msg.ticket_id ? db.getTicketById(msg.ticket_id) : null;
        if (tk && !canUserAccessTicket(currentUser, tk)) {
          return sendJson(res, 403, { error: 'Esta foto pertence a outro condomínio.' });
        }
        try {
          const result = await copilot.readPhoto({
            waId: msg.wa_id,
            mediaUrl: msg.media_url,
            mediaMime: msg.media_mime,
            contactName: tk?.contact_name || msg.sender_name || 'Contato',
          });
          return sendJson(res, 200, { result });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'POST' && pathname === '/api/copilot/suggest') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 25, key: 'ai-suggest' })) return;
        const body = await readJsonBody(req, 16 * 1024);
        const tk = db.getTicketById(Number(body.ticketId || 0));
        if (!tk) return sendJson(res, 404, { error: 'Conversa não encontrada.' });
        if (!canUserAccessTicket(currentUser, tk)) return sendJson(res, 403, { error: 'Conversa fora do seu condomínio.' });
        const msgs = db.listMessagesByTicket(tk.id, 30, false);
        try {
          const result = await copilot.suggestReply({
            contactName: tk.contact_name || tk.contact_phone || 'Contato',
            messages: msgs,
            condoRules: db.listCondoRules(),
            tone: body.tone === 'diplomatic' ? 'diplomatic' : 'normal',
          });
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'POST' && pathname === '/api/copilot/improve') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 25, key: 'ai-improve' })) return;
        const body = await readJsonBody(req, 16 * 1024);
        const tk = body.ticketId ? db.getTicketById(Number(body.ticketId)) : null;
        try {
          const result = await copilot.improveText({
            draftText: body.text,
            tone: body.tone === 'diplomatic' ? 'diplomatic' : 'normal',
            contactName: tk?.contact_name || '',
          });
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'POST' && pathname === '/api/copilot/summarize') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 20, key: 'ai-summarize' })) return;
        const body = await readJsonBody(req, 16 * 1024);
        const tk = db.getTicketById(Number(body.ticketId || 0));
        if (!tk) return sendJson(res, 404, { error: 'Conversa não encontrada.' });
        if (!canUserAccessTicket(currentUser, tk)) return sendJson(res, 403, { error: 'Conversa fora do seu condomínio.' });
        const msgs = db.listMessagesByTicket(tk.id, 40, false);
        try {
          const result = await copilot.summarizeChat({
            contactName: tk.contact_name || tk.contact_phone || 'Contato',
            sessionLabel: tk.session_label || tk.session_name,
            messages: msgs,
            condoRules: db.listCondoRules(),
          });
          return sendJson(res, 200, { result });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'POST' && pathname === '/api/copilot/occurrence') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 15, key: 'ai-occurrence' })) return;
        const body = await readJsonBody(req, 16 * 1024);
        const tk = db.getTicketById(Number(body.ticketId || 0));
        if (!tk) return sendJson(res, 404, { error: 'Conversa não encontrada.' });
        if (!canUserAccessTicket(currentUser, tk)) return sendJson(res, 403, { error: 'Conversa fora do seu condomínio.' });
        const msgs = db.listMessagesByTicket(tk.id, 50, false);
        try {
          const result = await copilot.generateOccurrence({
            contactName: tk.contact_name || tk.contact_phone || 'Contato',
            contactPhone: tk.contact_phone || '',
            sessionLabel: tk.session_label || tk.session_name,
            messages: msgs,
            operatorName: currentUser.name,
          });
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'POST' && pathname === '/api/copilot/shift-summary') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 15, key: 'ai-shift' })) return;
        try {
          const openPins = db.listPinnedNotes({ status: 'open', limit: 30, scopeCondoId });
          const unreadTickets = db.listTickets({ status: 'all', scopeCondoId }).filter((t) => Number(t.unread_count || 0) > 0);
          const result = await copilot.generateShiftSummary({
            openPins,
            unreadTickets,
            operatorName: currentUser.name,
          });
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'POST' && pathname === '/api/copilot/ask') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 25, key: 'ai-ask' })) return;
        const body = await readJsonBody(req, 16 * 1024);
        let activeContext = '';
        if (body.ticketId) {
          const tk = db.getTicketById(Number(body.ticketId));
          if (tk && !canUserAccessTicket(currentUser, tk)) {
            return sendJson(res, 403, { error: 'Conversa fora do seu condomínio.' });
          }
          if (tk) {
            const msgs = db.listMessagesByTicket(tk.id, 15, false);
            activeContext = `Contato: ${tk.contact_name || tk.contact_phone}\n` +
              msgs.map((m) => `${m.from_me ? 'Portaria' : tk.contact_name}: ${m.body || `[${m.type}]`}`).join('\n');
          }
        }
        try {
          const result = await copilot.askCondoAssistant({
            question: body.question,
            condoRules: db.listCondoRules(),
            activeContext,
          });
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      // Radar Inteligente de Antecipação (triagem sem resposta + rascunhos prontos)
      if (req.method === 'GET' && pathname === '/api/copilot/radar') {
        return sendJson(res, 200, { items: db.listTicketRadars(300, { scopeCondoId }) });
      }

      if (req.method === 'POST' && pathname === '/api/copilot/radar/analyze') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 20, key: 'ai-radar-one' })) return;
        const body = await readJsonBody(req, 8 * 1024);
        const ticketId = Number(body.ticketId || 0);
        if (!ticketId) return sendJson(res, 400, { error: 'Informe ticketId.' });
        const targetTk = db.getTicketById(ticketId);
        if (!targetTk) return sendJson(res, 404, { error: 'Conversa não encontrada.' });
        if (!canUserAccessTicket(currentUser, targetTk)) return sendJson(res, 403, { error: 'Conversa fora do seu condomínio.' });
        try {
          const radar = await runTicketRadarAnalysis(ticketId, { manual: true });
          return sendJson(res, 200, { radar });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      if (req.method === 'POST' && pathname === '/api/copilot/radar/dismiss') {
        const body = await readJsonBody(req, 8 * 1024);
        const ticketId = Number(body.ticketId || 0);
        if (!ticketId) return sendJson(res, 400, { error: 'Informe ticketId.' });
        const targetTk = db.getTicketById(ticketId);
        if (targetTk && !canUserAccessTicket(currentUser, targetTk)) return sendJson(res, 403, { error: 'Conversa fora do seu condomínio.' });
        cancelRadarTimer(ticketId);
        const radar = db.dismissTicketRadar(ticketId);
        if (radar) broadcast('radar-updated', { radar });
        return sendJson(res, 200, { radar });
      }

      if (req.method === 'POST' && pathname === '/api/copilot/radar/scan-unread') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 6, key: 'ai-radar-scan' })) return;
        const body = await readJsonBody(req, 8 * 1024);
        try {
          copilot.ensureFeatureReady('radar');
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
        const limit = Math.min(8, Math.max(1, Number(body.limit) || 6));
        const candidates = db.listUnansweredCandidateTickets({
          ignoreGroups: copilot.config.features.radarIgnoreGroups !== false,
          limit,
        }).filter((tk) => canUserAccessTicket(currentUser, tk));
        const results = [];
        for (const tk of candidates) {
          try {
            const r = await runTicketRadarAnalysis(tk.id, { manual: true });
            if (r) results.push(r);
          } catch {}
        }
        return sendJson(res, 200, {
          scanned: candidates.length,
          waitingCount: results.filter((x) => x.needs_reply).length,
          items: db.listTicketRadars(300, { scopeCondoId }),
        });
      }

      // Automatic / Manual SQLite Backups (Supervisor only)
      if (req.method === 'GET' && pathname === '/api/backups') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem visualizar backups.' });
        return sendJson(res, 200, { backups: backupManager.listBackups(), status: backupManager.getStatus() });
      }
      if (req.method === 'POST' && pathname === '/api/backups/run') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem executar backups.' });
        if (!requireRateLimit(req, res, { windowMs: 5 * 60 * 1000, max: 5, key: 'backup-run' })) return;
        try {
          const backup = backupManager.runBackup('manual');
          db.createAuditLog({
            action: 'backup_manual',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            original_body: `Backup manual criado: ${backup.filename} (${Math.round(backup.sizeBytes / 1024)} KB)`,
          });
          return sendJson(res, 200, { ok: true, backup, backups: backupManager.listBackups() });
        } catch (err) {
          return sendJson(res, 500, { error: safeErrorMessage(err) });
        }
      }

      // System Auto-Update (GitHub Releases — igual ID Pulse)
      if (req.method === 'GET' && pathname === '/api/update/status') {
        return sendJson(res, 200, { update: updater.getPublicState() });
      }
      if (req.method === 'POST' && pathname === '/api/update/config') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem configurar atualizações.' });
        const body = await readJsonBody(req, 16 * 1024);
        try {
          const update = updater.saveConfig({
            githubRepo: body.githubRepo,
            githubToken: body.githubToken,
            autoCheck: body.autoCheck,
          });
          return sendJson(res, 200, { update });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }
      if (req.method === 'POST' && pathname === '/api/update/check') {
        if (!requireRateLimit(req, res, { windowMs: 5 * 60 * 1000, max: 10, key: `upd-check:${currentUser.id}` })) return;
        const update = await updater.checkForUpdates();
        return sendJson(res, 200, { update });
      }
      if (req.method === 'POST' && pathname === '/api/update/download') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem baixar atualizações.' });
        try {
          const update = await updater.downloadUpdate();
          return sendJson(res, 200, { update });
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }
      if (req.method === 'POST' && pathname === '/api/update/install') {
        if (currentUser.role !== 'admin') return sendJson(res, 403, { error: 'Apenas supervisores podem instalar atualizações.' });
        if (!isLoopbackIp(getRequestIp(req))) return sendJson(res, 403, { error: 'Instalação permitida apenas localmente.' });
        try {
          const targetVer = updater.state.latestVersion || 'nova versão';
          db.createAuditLog({
            action: 'system_update',
            actor_user_id: currentUser.id,
            actor_name: currentUser.name,
            actor_email: currentUser.email,
            actor_role: currentUser.role,
            original_body: `Iniciou atualização automática do CentralZap 24h: v${CURRENT_VERSION} → v${targetVer}`,
          });
          const resData = updater.installUpdateAndRestart({
            onBeforeExit: () => {
              broadcastTrayEvent('tray-exit-for-update', { version: targetVer });
              setTimeout(() => shutdown(), 250);
            },
          });
          return sendJson(res, 200, resData);
        } catch (err) {
          return sendJson(res, 400, { error: safeErrorMessage(err) });
        }
      }

      // Voice Calls (WhatsApp full-duplex calls via CallLayer)
      if (req.method === 'GET' && pathname === '/api/calls') {
        const calls = scopeCondoId !== null
          ? wpp.listActiveCalls().filter((c) => canUserAccessSession(currentUser, c.sessionName))
          : wpp.listActiveCalls();
        return sendJson(res, 200, { calls });
      }
      if (req.method === 'POST' && pathname === '/api/calls/start') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 20, key: 'call-start' })) return;
        const body = await readJsonBody(req, 8 * 1024);
        let sessionName = String(body.sessionName || '').trim();
        let chatId = String(body.chatId || '').trim();
        if (body.ticketId) {
          const tk = db.getTicketById(Number(body.ticketId));
          if (!tk) return sendJson(res, 404, { error: 'Conversa não encontrada.' });
          if (!canUserAccessTicket(currentUser, tk)) return sendJson(res, 403, { error: 'Conversa fora do seu condomínio.' });
          sessionName = tk.session_name;
          chatId = tk.chat_id;
        } else if (sessionName && !canUserAccessSession(currentUser, sessionName)) {
          return sendJson(res, 403, { error: 'Esta conta WhatsApp não pertence ao seu condomínio.' });
        }
        if (!sessionName || !chatId) {
          return sendJson(res, 400, { error: 'Informe ticketId ou sessionName + chatId.' });
        }
        const call = await wpp.startVoiceCall(sessionName, chatId);
        return sendJson(res, 200, { call });
      }
      if (req.method === 'POST' && pathname === '/api/calls/accept') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: `call-act:${currentUser.id}` })) return;
        const body = await readJsonBody(req, 8 * 1024);
        const sessionName = String(body.sessionName || '').trim();
        if (!sessionName) return sendJson(res, 400, { error: 'Informe sessionName.' });
        if (!canUserAccessSession(currentUser, sessionName)) return sendJson(res, 403, { error: 'Esta conta WhatsApp não pertence ao seu condomínio.' });
        const call = await wpp.acceptVoiceCall(sessionName, body.callId ? String(body.callId) : undefined);
        return sendJson(res, 200, { call });
      }
      if (req.method === 'POST' && pathname === '/api/calls/reject') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: `call-act:${currentUser.id}` })) return;
        const body = await readJsonBody(req, 8 * 1024);
        const sessionName = String(body.sessionName || '').trim();
        if (!sessionName) return sendJson(res, 400, { error: 'Informe sessionName.' });
        if (!canUserAccessSession(currentUser, sessionName)) return sendJson(res, 403, { error: 'Esta conta WhatsApp não pertence ao seu condomínio.' });
        const call = await wpp.rejectVoiceCall(sessionName, body.callId ? String(body.callId) : undefined);
        return sendJson(res, 200, { ok: true, call });
      }
      if (req.method === 'POST' && pathname === '/api/calls/end') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: `call-act:${currentUser.id}` })) return;
        const body = await readJsonBody(req, 8 * 1024);
        const sessionName = String(body.sessionName || '').trim();
        if (!sessionName) return sendJson(res, 400, { error: 'Informe sessionName.' });
        if (!canUserAccessSession(currentUser, sessionName)) return sendJson(res, 403, { error: 'Esta conta WhatsApp não pertence ao seu condomínio.' });
        const call = await wpp.endVoiceCall(sessionName, body.callId ? String(body.callId) : undefined);
        return sendJson(res, 200, { ok: true, call });
      }
      if (req.method === 'POST' && pathname === '/api/calls/mute') {
        if (!requireRateLimit(req, res, { windowMs: 60 * 1000, max: 30, key: `call-act:${currentUser.id}` })) return;
        const body = await readJsonBody(req, 8 * 1024);
        const sessionName = String(body.sessionName || '').trim();
        if (!sessionName) return sendJson(res, 400, { error: 'Informe sessionName.' });
        if (!canUserAccessSession(currentUser, sessionName)) return sendJson(res, 403, { error: 'Esta conta WhatsApp não pertence ao seu condomínio.' });
        const call = await wpp.setVoiceCallMute(sessionName, Boolean(body.muted), body.callId ? String(body.callId) : undefined);
        return sendJson(res, 200, { call });
      }

      // Metrics
      if (req.method === 'GET' && pathname === '/api/metrics') {
        if (!db.hasPermission(currentUser, 'can_view_dashboard')) {
          return sendJson(res, 403, { error: 'Seu perfil não tem permissão para visualizar o Painel.' });
        }
        return sendJson(res, 200, {
          metrics: db.getMetrics(),
          sessions: wpp.listSessions(),
          savedSessions: wpp.listSavedSessions(),
          sessionConfigs: db.listSessionConfigs(),
        });
      }

      return sendJson(res, 404, { error: 'Endpoint não encontrado.' });
    }

    // Static frontend (public assets only)
    const reqPath = pathname === '/' ? '/index.html' : pathname;
    const safePath = path.normalize(reqPath).replace(/^([/\\])+/, '');
    const filePath = path.join(PUBLIC_DIR, safePath);
    if ((filePath === PUBLIC_DIR || filePath.startsWith(PUBLIC_DIR + path.sep)) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const staticHeaders = {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      };
      if (ext === '.html' || ext === '.js' || ext === '.css') {
        staticHeaders['Cache-Control'] = 'no-cache, no-store, must-revalidate';
        staticHeaders['Pragma'] = 'no-cache';
        staticHeaders['Expires'] = '0';
      }
      res.writeHead(200, staticHeaders);
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    sendJson(res, 404, { error: 'Não encontrado.' });
  } catch (err) {
    console.error('[api-error]', err?.message || err);
    const status = err?.message === 'JSON inválido.' || String(err?.message || '').includes('payload muito grande') ? 400 : 500;
    sendJson(res, status, { error: status === 400 ? (err?.message || 'Requisição inválida.') : safeErrorMessage(err) });
  }
});

const callWss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws/call') {
      socket.destroy();
      return;
    }
    if (req.headers.origin) {
      const originCheck = isOriginAllowed(req, req.headers.origin);
      if (!originCheck.allowed) {
        recordSecurityEvent({
          action: 'security_origin_blocked',
          req,
          detail: `WebSocket /ws/call bloqueado de origem não autorizada: ${String(req.headers.origin).slice(0, 120)}`,
          alertSupervisor: true,
          throttleKey: `ws-origin:${getRequestIp(req)}`,
        });
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    const user = getAuthUser(req, { allowQueryToken: true, allowCookie: true });
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const sessionName = String(url.searchParams.get('session') || '').trim();
    if (!canUserAccessSession(user, sessionName)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const sess = wpp.sessions.get(sessionName);
    if (!sessionName || !sess || !sess.client) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    callWss.handleUpgrade(req, socket, head, (ws) => {
      const sub = wpp.attachCallAudioStream(sessionName, (pcmBuf) => {
        if (ws.readyState === 1) {
          try { ws.send(pcmBuf, { binary: true }); } catch {}
        }
      });
      ws.on('message', (data, isBinary) => {
        if (isBinary && Buffer.isBuffer(data) && data.length) {
          wpp.pushVoiceCallPcm(sessionName, data).catch(() => {});
        }
      });
      const cleanup = () => {
        try { sub?.dispose?.(); } catch {}
      };
      ws.on('close', cleanup);
      ws.on('error', cleanup);
    });
  } catch {
    try { socket.destroy(); } catch {}
  }
});

server.listen(PORT, HOST, () => {
  console.log(`CentralZap 24h v${CURRENT_VERSION} rodando em http://${HOST}:${PORT}`);
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1') {
    console.log('[AVISO] Servidor exposto na rede. Garanta HTTPS/reverse-proxy e credenciais fortes.');
  }
  wpp.startWatchdog();
  updater.startBackgroundChecks();
  backupManager.start();
  wpp.autoStartSaved().catch((err) => console.error('Falha ao reconectar celulares salvos:', err?.message));
});

async function shutdown() {
  backupManager.stop();
  await wpp.closeAll();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
