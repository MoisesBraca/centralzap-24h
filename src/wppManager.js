const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const wppconnect = require('@wppconnect-team/wppconnect');
// Silence noisy per-frame debug spam (e.g. "Emitting onCallAudioFrame") in server.log
if (wppconnect.defaultLogger) {
  wppconnect.defaultLogger.level = 'info';
}
const db = require('./db');
const { validateWebhookUrlWithDns } = require('./urlGuard');
const { remuxAudioDataUrlToOgg } = require('./audioRemux');

const TOKENS_DIR = path.join(db.DATA_DIR, 'tokens');
const MEDIA_DIR = path.join(db.DATA_DIR, 'media');
const AVATARS_DIR = path.join(db.DATA_DIR, 'avatars');

for (const dir of [TOKENS_DIR, MEDIA_DIR, AVATARS_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// Clean up any deferred .trash_* token dirs left from prior Windows Chrome locks
try {
  for (const entry of fs.readdirSync(TOKENS_DIR, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith('.trash_')) {
      fs.rmSync(path.join(TOKENS_DIR, entry.name), { recursive: true, force: true });
    }
  }
} catch {}

const BOT_SENDER = { id: null, name: 'Robô Automático' };

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/ogg': 'ogg',
  'audio/ogg; codecs=opus': 'ogg',
  'audio/ogg;codecs=opus': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/plain': 'txt',
};

// Message types that are never a "person talking" and must not trigger auto-replies.
const SKIP_INGEST_TYPES = new Set(['gp2', 'e2e_notification', 'notification_template', 'protocol']);
const AUTO_ELIGIBLE_TYPES = new Set(['chat', 'image', 'video', 'ptt', 'audio', 'document', 'location', 'vcard', 'multi_vcard', 'sticker']);

const BACKLOG_LIMIT_MS = 10 * 60 * 1000; // tolerate PC clock skew while still skipping old backlog after a restart
const WATCHDOG_INTERVAL_MS = 45 * 1000;
const MAX_RECONNECT_ATTEMPTS = 5;
const PROFILE_LOCK_FILES = ['lockfile', 'SingletonLock', 'SingletonSocket', 'SingletonCookie', 'DevToolsActivePort'];

function isRecoverableBrowserLaunchError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  if (!msg) return false;
  return (
    msg.includes('already running for') ||
    msg.includes('failed to launch the browser process') ||
    msg.includes('processsingleton') ||
    msg.includes('userdatadir') ||
    msg.includes('target closed') ||
    msg.includes('ws endpoint') ||
    msg.includes('browser has disconnected')
  );
}

// ---------- helpers ----------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rand = (min, max) => Math.floor(min + Math.random() * (max - min + 1));
const jitter = (ms, pct = 0.2) => Math.round(ms * (1 - pct + Math.random() * pct * 2));

// How long the "typing…" indicator stays on, proportional to the text length.
function typingDuration(text, kind) {
  const len = String(text || '').length;
  if (kind === 'auto') return jitter(Math.min(9000, Math.max(2200, 1200 + len * 40)));
  return jitter(Math.min(2500, Math.max(700, 500 + len * 15)));
}

function sanitizeName(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

function normalizeRecipient(to) {
  const cleaned = String(to || '').trim();
  if (!cleaned) return '';
  if (cleaned.includes('@')) return cleaned;
  const digits = cleaned.replace(/\D/g, '');
  return digits ? `${digits}@c.us` : cleaned;
}

function extractChatId(msg) {
  if (typeof msg.chatId === 'string') return msg.chatId;
  if (msg.chatId?._serialized) return msg.chatId._serialized;
  return msg.fromMe ? msg.to || msg.from : msg.from || msg.to;
}

function isIgnoredChatId(chatId) {
  const id = String(chatId || '').toLowerCase();
  if (!id) return true;
  if (id.endsWith('@newsletter') || id.endsWith('@broadcast') || id.endsWith('@bot')) return true;
  return !(id.endsWith('@c.us') || id.endsWith('@lid') || id.endsWith('@g.us'));
}

function extractWaId(msg) {
  if (typeof msg.id === 'string') return msg.id;
  return msg.id?._serialized || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function isMediaMessage(msg) {
  return Boolean(msg.isMedia || msg.isMMS || ['image', 'video', 'audio', 'ptt', 'document', 'sticker'].includes(msg.type));
}

function extractBodyText(msg) {
  if (msg.caption) return msg.caption;
  if (msg.type === 'chat' || msg.type === 'revoked') return typeof msg.body === 'string' ? msg.body : '';
  if (msg.type === 'call_log') return '📞 Chamada de voz/vídeo';
  if (msg.type === 'document') return msg.filename || '[Documento]';
  if (msg.type === 'ptt' || msg.type === 'audio') return '[Áudio]';
  if (msg.type === 'image') return '[Imagem]';
  if (msg.type === 'video') return '[Vídeo]';
  if (msg.type === 'sticker') return '[Figurinha]';
  if (msg.type === 'location') return `[Localização: ${msg.lat || ''}, ${msg.lng || ''}]`;
  if (typeof msg.body === 'string' && !msg.body.startsWith('/9j/') && msg.body.length < 2000) {
    return msg.body;
  }
  return `[${msg.type || 'mensagem'}]`;
}

function normalizeText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isWithinHours(startStr, endStr, now = new Date()) {
  if (!startStr || !endStr) return false;
  const [sh, sm] = startStr.split(':').map(Number);
  const [eh, em] = endStr.split(':').map(Number);
  if ([sh, sm, eh, em].some(Number.isNaN)) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  const start = sh * 60 + sm;
  const end = eh * 60 + em;
  if (start <= end) return cur >= start && cur <= end;
  return cur >= start || cur <= end; // crosses midnight
}

// Whole-word / whole-phrase matching ("1" only matches a message that is just "1").
function matchesKeywords(bodyText, keywordsCsv) {
  const text = normalizeText(bodyText)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return false;
  const keys = String(keywordsCsv || '')
    .split(',')
    .map((k) => normalizeText(k).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  for (const k of keys) {
    if (k.length <= 2) {
      if (text === k) return true;
      continue;
    }
    if (new RegExp(`(^|\\s)${escapeRegex(k)}(\\s|$)`).test(text)) return true;
  }
  return false;
}

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

function firstName(name) {
  const s = String(name || '').trim();
  if (!s || /^\+?\d[\d\s-]*$/.test(s) || s.includes('@')) return '';
  return s.split(/\s+/)[0];
}

// Supports {nome}, {condominio}, {saudacao}, {hora} inside rule texts.
function applyVars(text, ticket) {
  const first = firstName(ticket.contact_name);
  return String(text || '')
    .replace(/\s*\{nome\}/gi, first ? ` ${first}` : '')
    .replace(/\{condominio\}/gi, ticket.condo_name || 'Portaria')
    .replace(/\{saudacao\}/gi, greeting())
    .replace(/\{hora\}/gi, new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))
    .trim();
}

class WppManager {
  constructor(emitter) {
    this.emitter = emitter;
    this.sessions = new Map();
    this.seenWaIds = new Set();
    this.autoMarks = new Map(); // `${session}:${chat}` -> [{ text, at }]  (texts the robot sent)
    this.panelSenders = new Map(); // `${session}:${chat}` -> [{ user, at }] (who sent from our panel)
    this.pendingOutboundMedia = new Map(); // `${session}:${chat}` -> [{ buffer, mime, ext, filename, category, at }]
    this.pendingPanelDeletes = new Set(); // waId currently being deleted from our panel (prevents race with onRevokedMessage)
    this.deletedSessions = new Set(); // sessions recently deleted whose token folder is awaiting Windows lock release
    this.chatAutoLog = new Map(); // `${session}:${chat}` -> [timestamps]  (loop guard)
    this.typingPulses = new Map(); // `${session}:${chat}` -> last pulse timestamp
    this.presenceSubscribed = new Map(); // `${session}:${jid}` -> last subscribe timestamp
    this.avatarAttempted = new Map(); // `${session}:${chat}` -> timestamp
    this.activeCalls = new Map(); // sessionName -> active/ringing call state
    this.callPushing = new Set(); // sessionName currently pushing PCM frame to CDP
    this.callAudioSinks = new Map(); // sessionName -> Set<fn(pcmBuf, sampleRate)>
    this.callRemoteFrameLogged = new Set(); // sessionName logged once per call
    this.recentMediaMeta = new Map(); // `${session}:${chat}:${type}` -> recent SD media metadata for HD dual-upload dedup
    this.mergedHdWaIds = new Set(); // HD child waIds merged into their parent SD bubble
    this.watchdogTimer = null;
  }

  emit(eventName, payload) {
    if (typeof this.emitter === 'function') this.emitter(eventName, payload);
  }

  async dispatchWebhooks(eventType, payload) {
    const hooks = db.listWebhooks().filter((h) => h.active);
    for (const hook of hooks) {
      const allowed = String(hook.events || '')
        .split(',')
        .map((s) => s.trim());
      if (!allowed.includes(eventType) && !allowed.includes('*')) continue;
      const check = await validateWebhookUrlWithDns(hook.url);
      if (!check.ok) continue; // block SSRF / private DNS / invalid destinations
      fetch(check.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'CentralZap-Webhook/1.0' },
        body: JSON.stringify({ event: eventType, timestamp: new Date().toISOString(), payload }),
        signal: AbortSignal.timeout(6000),
      }).catch(() => {});
    }
  }

  listSavedSessions() {
    try {
      return fs
        .readdirSync(TOKENS_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith('.trash_') && !this.deletedSessions.has(d.name))
        .map((d) => d.name);
    } catch {
      return [];
    }
  }

  serializeSession(s) {
    const cfg = db.getSessionConfig(s.name);
    return {
      name: s.name,
      label: cfg?.label || s.name,
      condo_id: cfg?.condo_id || null,
      condo_name: cfg?.condo_name || null,
      condo_color: cfg?.condo_color || null,
      auto_reply_enabled: cfg ? Boolean(cfg.auto_reply_enabled) : false,
      ignore_groups: cfg ? Boolean(cfg.ignore_groups) : true,
      max_auto_per_hour: cfg?.max_auto_per_hour ?? 40,
      human_pause_minutes: cfg?.human_pause_minutes ?? 60,
      status: s.status,
      health: s.health,
      health_message: s.healthMessage || '',
      socketState: s.socketState || null,
      lastCheckAt: s.lastCheckAt || null,
      reconnectAttempts: s.reconnectAttempts || 0,
      qr: s.qr,
      qrAttempts: s.qrAttempts,
      loading: s.loading,
      headless: s.headless,
      hostDevice: s.hostDevice,
      error: s.error,
      createdAt: s.createdAt,
    };
  }

  listSessions() {
    return Array.from(this.sessions.values()).map((s) => this.serializeSession(s));
  }

  broadcastSessions() {
    this.emit('sessions', {
      sessions: this.listSessions(),
      savedSessions: this.listSavedSessions(),
      sessionConfigs: db.listSessionConfigs(),
    });
  }

  getClient(sessionName) {
    const s = this.sessions.get(sessionName);
    if (!s || !s.client) {
      throw new Error(`Celular/Sessão "${sessionName}" não está conectado.`);
    }
    return s.client;
  }

  // ---------- health / alerts ----------
  markHealth(state, health, message = '') {
    const changed = state.health !== health || state.healthMessage !== message;
    const wasProblem = state.health === 'offline' || state.health === 'reconnecting';
    state.health = health;
    state.healthMessage = message;
    if (!changed) return;
    this.broadcastSessions();
    const label = db.getSessionConfig(state.name)?.label || state.name;
    if (health === 'offline') {
      this.emit('alert', { session: state.name, level: 'error', message: `📵 ${label}: ${message || 'celular offline'}` });
    } else if (health === 'reconnecting') {
      this.emit('alert', { session: state.name, level: 'warn', message: `🔄 ${label}: ${message || 'reconectando...'}` });
    } else if (health === 'ok' && wasProblem) {
      this.emit('alert', { session: state.name, level: 'ok', message: `✅ ${label}: conexão restabelecida` });
    }
  }

  startWatchdog() {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      for (const state of this.sessions.values()) {
        this.checkSession(state).catch(() => {});
      }
    }, WATCHDOG_INTERVAL_MS);
  }

  async checkSession(state) {
    if (!state.client || state.checking || state.reconnecting) return;
    state.checking = true;
    try {
      const connected = await Promise.race([
        state.client.isConnected(),
        sleep(15000).then(() => {
          throw new Error('timeout');
        }),
      ]);
      state.lastCheckAt = Date.now();
      state.deadCount = 0;
      if (connected) {
        state.failCount = 0;
        if (state.health !== 'ok') this.markHealth(state, 'ok');
        this.subscribeRecentPresences(state.name, 40).catch(() => {});
      } else {
        state.failCount += 1;
        if (state.failCount >= 2 && state.health === 'ok') {
          this.markHealth(state, 'offline', 'Celular sem conexão com o WhatsApp (verifique a internet do aparelho)');
        }
      }
    } catch {
      // The page/browser itself is not answering: this is the case where restarting helps.
      state.deadCount = (state.deadCount || 0) + 1;
      if (state.deadCount >= 2 && state.health === 'ok') {
        this.markHealth(state, 'offline', 'Navegador da sessão não responde');
      }
      if (state.deadCount >= 3) {
        this.reconnect(state.name).catch(() => {});
      }
    } finally {
      state.checking = false;
    }
  }

  async reconnect(name, { delayMs = 0 } = {}) {
    const state = this.sessions.get(name);
    if (!state || state.reconnecting || state.manualClose) return;
    state.reconnecting = true;
    this.clearRetryTimer(state);
    const attempts = (state.reconnectAttempts || 0) + 1;

    if (attempts > MAX_RECONNECT_ATTEMPTS) {
      state.reconnecting = false;
      this.markHealth(state, 'offline', 'Não foi possível reconectar sozinho. Abra a aba Celulares e reconecte manualmente.');
      return;
    }

    this.markHealth(state, 'reconnecting', `Reconectando (tentativa ${attempts} de ${MAX_RECONNECT_ATTEMPTS})...`);
    await this.closeClientSafely(state, 5000);
    await this.cleanupSessionBrowserLock(path.join(TOKENS_DIR, name));
    state.status = 'closed';
    await sleep(delayMs || Math.min(60000, 5000 * attempts * attempts));
    state.reconnecting = false;
    if (state.manualClose || this.sessions.get(name) !== state) return;
    await this.startSession(name, {}, { auto: true, attempts });
  }

  async autoStartSaved() {
    if (process.env.AUTO_START === '0') return;
    const saved = new Set(this.listSavedSessions());
    const toStart = db.listSessionConfigs().filter((c) => c.auto_start && saved.has(c.session_name));
    for (const cfg of toStart) {
      this.startSession(cfg.session_name, {}, { auto: true, attempts: 0 }).catch(() => {});
      await sleep(7000); // stagger browsers so the machine is not overloaded
    }
  }

  // ---------- chat names & real phone numbers (@lid -> PN) ----------
  async resolveChatName(ticket) {
    if (!ticket) return;
    const s = this.sessions.get(ticket.session_name);
    if (!s?.client) return;

    const patch = {};
    const lidRaw = String(ticket.chat_id || '').split('@')[0];
    const cur = String(ticket.contact_name || '');
    const needsName = !cur || cur === ticket.contact_phone || cur === lidRaw || cur === ticket.chat_id || cur.includes('@');

    if (needsName && typeof s.client.getChatById === 'function') {
      try {
        const chat = await s.client.getChatById(ticket.chat_id);
        const realName =
          chat?.name ||
          chat?.formattedTitle ||
          chat?.groupMetadata?.subject ||
          chat?.contact?.name ||
          chat?.contact?.pushname ||
          '';
        if (realName && !String(realName).includes('@') && realName !== ticket.contact_phone && realName !== lidRaw) {
          patch.contact_name = realName;
        }
      } catch {}
    }

    const needsPhone =
      !ticket.is_group &&
      String(ticket.chat_id || '').endsWith('@lid') &&
      (!ticket.contact_phone || ticket.contact_phone === lidRaw);

    if (needsPhone && typeof s.client.getPnLidEntry === 'function') {
      try {
        const entry = await s.client.getPnLidEntry(ticket.chat_id);
        const pnRaw =
          entry?.phoneNumber?.id ||
          entry?.phoneNumber?.user ||
          String(entry?.phoneNumber?._serialized || '').split('@')[0] ||
          '';
        const pn = String(pnRaw).replace(/\D/g, '');
        if (pn && /^\d{10,15}$/.test(pn)) {
          patch.contact_phone = pn;
        }
        if (!patch.contact_name && needsName) {
          const cname = entry?.contact?.name || entry?.contact?.pushname || '';
          if (cname && !cname.includes('@')) patch.contact_name = cname;
        }
      } catch {}
    }

    if (Object.keys(patch).length > 0) {
      const updated = db.updateTicket(ticket.id, patch);
      this.emit('ticket-update', updated);
    }
  }

  // ---------- avatars ----------
  async downloadAvatar(sessionName, chatId, remoteUrl) {
    if (!remoteUrl || !String(remoteUrl).startsWith('http')) return '';
    try {
      const res = await fetch(remoteUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return '';
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) return '';
      const safe = `${sessionName}_${chatId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 90);
      const fileName = `${safe}.jpg`;
      fs.writeFileSync(path.join(AVATARS_DIR, fileName), buf);
      return `/avatars/${fileName}`;
    } catch {
      return '';
    }
  }

  async ensureAvatar(ticket, thumbObj = null) {
    if (!ticket || ticket.avatar_url) return;
    const s = this.sessions.get(ticket.session_name);
    if (!s?.client) return;

    const key = `${ticket.session_name}:${ticket.chat_id}`;
    const lastTry = this.avatarAttempted.get(key) || 0;
    if (Date.now() - lastTry < 6 * 60 * 60 * 1000) return;
    this.avatarAttempted.set(key, Date.now());

    try {
      let remoteUrl = thumbObj?.img || thumbObj?.eurl || thumbObj?.imgFull || '';
      if (!remoteUrl && typeof s.client.getProfilePicFromServer === 'function') {
        const pic = await s.client.getProfilePicFromServer(ticket.chat_id);
        remoteUrl = typeof pic === 'string' ? pic : pic?.img || pic?.eurl || pic?.imgFull || '';
      }
      if (!remoteUrl) return;
      const localUrl = await this.downloadAvatar(ticket.session_name, ticket.chat_id, remoteUrl);
      if (!localUrl) return;
      const updated = db.updateTicket(ticket.id, { avatar_url: localUrl });
      this.emit('ticket-update', updated);
    } catch {
      // Contact may hide profile photo (privacy setting)
    }
  }

  async backfillAvatars(sessionName, chatThumbMap = new Map()) {
    // Only use thumbnails already in memory (zero burst of server calls) + gently resolve @lid phones
    const tickets = db.listTickets({ sessionName }).slice(0, 50);
    for (const t of tickets) {
      if (!this.sessions.get(sessionName)?.client) break;
      const thumb = chatThumbMap.get(t.chat_id) || null;
      if (!t.avatar_url && thumb) {
        await this.ensureAvatar(t, thumb);
      }
      if (!t.is_group && String(t.chat_id || '').endsWith('@lid') && t.contact_phone === String(t.chat_id).split('@')[0]) {
        await this.resolveChatName(t);
        await sleep(150);
      }
    }
  }

  // ---------- media (non-blocking with timeout so chats never freeze) ----------
  async saveMediaFromMessage(client, message, waId) {
    if (!isMediaMessage(message)) return {};
    try {
      const mime = (message.mimetype || 'application/octet-stream').toLowerCase();
      const baseMime = mime.split(';')[0].trim();
      const extFromFilename = message.filename ? path.extname(message.filename).replace('.', '') : '';
      const ext = MIME_TO_EXT[mime] || MIME_TO_EXT[baseMime] || extFromFilename || 'bin';
      const safeId = waId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(-60);
      const fileName = `${safeId}.${ext}`;
      const fullPath = path.join(MEDIA_DIR, fileName);

      // Already cached on disk -> instant return without calling WhatsApp
      if (fs.existsSync(fullPath)) {
        return { media_url: `/media/${fileName}`, media_mime: baseMime, media_filename: message.filename || fileName };
      }

      const buffer = await Promise.race([
        client.decryptFile(message),
        sleep(12000).then(() => null),
      ]);
      if (!buffer || !buffer.length) return {};
      fs.writeFileSync(fullPath, buffer);
      return { media_url: `/media/${fileName}`, media_mime: baseMime, media_filename: message.filename || fileName };
    } catch {
      return {};
    }
  }

  hydrateMediaAsync(client, message, fileWaId, ticketId, targetWaId = fileWaId) {
    if (!client || !isMediaMessage(message)) return;
    this.saveMediaFromMessage(client, message, fileWaId)
      .then((mediaInfo) => {
        if (!mediaInfo?.media_url) return;
        const updated = db.updateMessageMedia(targetWaId, mediaInfo);
        if (updated) {
          this.emit('message-media', {
            ticket_id: ticketId,
            wa_id: targetWaId,
            media_url: updated.media_url,
            media_mime: updated.media_mime,
            media_filename: updated.media_filename,
          });
        }
      })
      .catch(() => {});
  }

  extractParentWaId(msg) {
    const raw =
      msg?.parentMsgId ??
      msg?.messageAssociation?.parentMessageKey ??
      msg?.targetMsgId ??
      null;
    if (!raw) return '';
    if (typeof raw === 'string') return raw;
    if (raw._serialized) return String(raw._serialized);
    return '';
  }

  extractMediaMeta(msg) {
    return {
      size: Number(msg?.size || 0),
      width: Number(msg?.width || 0),
      height: Number(msg?.height || 0),
      duration: Number(msg?.duration || 0),
      caption: String(msg?.caption || '').trim(),
      senderKey: String(msg?.author || msg?.sender?.id?._serialized || msg?.sender?.id || msg?.from || ''),
    };
  }

  findHdUpgradeParent(sessionName, chatId, message, ts) {
    const type = message?.type;
    if (type !== 'image' && type !== 'video') return null;

    const fromMe = Boolean(message.fromMe);
    const key = `${sessionName}:${chatId}:${type}`;
    const now = Date.now();
    const list = (this.recentMediaMeta.get(key) || []).filter((e) => now - e.recordedAt < 90000);
    if (list.length) this.recentMediaMeta.set(key, list);
    else this.recentMediaMeta.delete(key);

    // Layer 1: WhatsApp protocol parent / association metadata
    const parentWaId = this.extractParentWaId(message);
    if (parentWaId) {
      const parentRow = db.getMessageByWaId(parentWaId);
      if (parentRow && parentRow.type === type) {
        return { waId: parentRow.wa_id, ticketId: parentRow.ticket_id };
      }
    }
    const assoc = String(message?.associationType || message?.messageAssociation?.associationType || '').toUpperCase();
    if (assoc && /HD|HIGH_QUALITY|PAIRED|DUAL/i.test(assoc) && !assoc.includes('ALBUM')) {
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].fromMe === fromMe) {
          return { waId: list[i].waId, ticketId: list[i].ticketId };
        }
      }
    }

    // Layer 2: SD -> HD signature fallback (zero false positives on albums)
    const meta = this.extractMediaMeta(message);
    for (let i = list.length - 1; i >= 0; i--) {
      const prev = list[i];
      if (prev.fromMe !== fromMe) continue;
      if (meta.senderKey && prev.senderKey && meta.senderKey !== prev.senderKey) continue;
      const dt = ts - prev.ts;
      if (dt < -5000 || dt > 60000) continue;
      if (meta.caption && meta.caption !== prev.caption) continue;

      if (type === 'video') {
        if (
          meta.duration > 0 &&
          prev.duration > 0 &&
          Math.abs(meta.duration - prev.duration) <= 1 &&
          prev.size > 0 &&
          meta.size > prev.size * 1.25
        ) {
          return { waId: prev.waId, ticketId: prev.ticketId };
        }
      } else if (type === 'image') {
        if (
          prev.size > 0 &&
          meta.size > prev.size * 1.5 &&
          meta.width > 0 &&
          meta.height > 0 &&
          prev.width > 0 &&
          prev.height > 0 &&
          (meta.width > prev.width * 1.25 || meta.height > prev.height * 1.25) &&
          Math.abs(meta.width / meta.height - prev.width / prev.height) < 0.08
        ) {
          return { waId: prev.waId, ticketId: prev.ticketId };
        }
      }
    }
    return null;
  }

  rememberMediaMeta(sessionName, chatId, type, entry) {
    if (type !== 'image' && type !== 'video') return;
    const key = `${sessionName}:${chatId}:${type}`;
    const now = Date.now();
    const list = (this.recentMediaMeta.get(key) || []).filter((e) => now - e.recordedAt < 90000);
    list.push({ ...entry, recordedAt: now });
    if (list.length > 8) list.splice(0, list.length - 8);
    this.recentMediaMeta.set(key, list);
  }

  // ---------- human-like sending ----------
  enqueue(state, fn) {
    const run = state.queue.then(() => fn());
    state.queue = run.catch(() => {});
    return run;
  }

  /**
   * Outgoing message pipeline:
   * - Operator messages: sent IMMEDIATELY (live typing pulse already runs while typing in UI -> zero sluggish delay!).
   * - Automatic robot messages: full anti-ban humanized pacing (read delay -> sendSeen -> proportional "digitando…" -> send).
   */
  async humanSend(sessionName, chatId, { kind = 'operator', text = '', indicator = 'typing' } = {}, sendFn) {
    const state = this.sessions.get(sessionName);
    if (!state || !state.client) throw new Error(`Celular/Sessão "${sessionName}" não está conectado.`);
    const client = state.client;

    if (kind === 'operator') {
      return this.enqueue(state, async () => {
        try {
          return await sendFn(client);
        } finally {
          state.lastSendAt = Date.now();
          const stop = indicator === 'recording' ? client.stopRecording : client.stopTyping;
          if (typeof stop === 'function') stop.call(client, chatId).catch(() => {});
        }
      });
    }

    return this.enqueue(state, async () => {
      const gap = rand(2500, 5000);
      const wait = (state.lastSendAt || 0) + gap - Date.now();
      if (wait > 0) await sleep(wait);

      await sleep(rand(1200, 3000)); // natural reading time
      await client.sendSeen(chatId).catch(() => {});
      await sleep(rand(400, 900));

      const duration = indicator === 'recording' ? rand(900, 1800) : typingDuration(text, 'auto');
      this.emit('bot-typing', { session: sessionName, chat_id: chatId, active: true });
      try {
        if (indicator === 'recording' && typeof client.startRecording === 'function') {
          await client.startRecording(chatId, duration + 1500);
        } else {
          await client.startTyping(chatId, duration + 1500);
        }
      } catch {}
      await sleep(duration);

      try {
        return await sendFn(client);
      } finally {
        state.lastSendAt = Date.now();
        this.emit('bot-typing', { session: sessionName, chat_id: chatId, active: false });
        const stop = indicator === 'recording' ? client.stopRecording : client.stopTyping;
        if (typeof stop === 'function') stop.call(client, chatId).catch(() => {});
      }
    });
  }

  async sendTypingPulse(sessionName, to, durationMs = 5000) {
    const s = this.sessions.get(sessionName);
    if (!s?.client) return;
    const chatId = normalizeRecipient(to);
    const key = `${sessionName}:${chatId}`;
    const now = Date.now();
    if (now - (this.typingPulses.get(key) || 0) < 3500) return;
    this.typingPulses.set(key, now);
    try {
      await s.client.startTyping(chatId, durationMs);
    } catch {}
  }

  rememberPanelSender(sessionName, chatId, actor) {
    if (!actor || !actor.id) return;
    const key = `${sessionName}:${chatId}`;
    const now = Date.now();
    const list = (this.panelSenders.get(key) || []).filter((entry) => now - entry.at < 20000);
    list.push({ user: { id: actor.id, name: actor.name || actor.email || '', email: actor.email || '' }, at: now });
    this.panelSenders.set(key, list);
  }

  consumePanelSender(sessionName, chatId) {
    const key = `${sessionName}:${chatId}`;
    const now = Date.now();
    const list = (this.panelSenders.get(key) || []).filter((entry) => now - entry.at < 20000);
    if (!list.length) {
      this.panelSenders.delete(key);
      return null;
    }
    const first = list.shift();
    if (list.length) this.panelSenders.set(key, list);
    else this.panelSenders.delete(key);
    return first.user;
  }

  markHumanReplyNow(sessionName, chatId) {
    try {
      const tk = db.findTicketForPresence(sessionName, chatId);
      if (tk?.id) {
        const hadAuto = Number(tk.last_auto_reply_at || 0) > Number(tk.last_human_reply_at || 0);
        const updated = db.updateTicket(tk.id, { last_human_reply_at: Date.now() });
        if (hadAuto && updated) this.emit('ticket-update', updated);
      }
    } catch {}
  }

  async sendText(sessionName, to, message, quotedWaId = null, kind = 'operator', actor = null) {
    const chatId = normalizeRecipient(to);
    if (actor && kind !== 'auto') this.rememberPanelSender(sessionName, chatId, actor);
    if (kind !== 'auto') this.markHumanReplyNow(sessionName, chatId);
    const res = await this.humanSend(sessionName, chatId, { kind, text: message }, (client) =>
      quotedWaId ? client.reply(chatId, message, quotedWaId) : client.sendText(chatId, message)
    );
    const waId = typeof res?.id === 'string' ? res.id : res?.id?._serialized || null;
    if (waId) {
      if (kind === 'auto') {
        db.setMessageSender(waId, BOT_SENDER);
      } else if (actor) {
        db.setMessageSender(waId, actor);
      }
    }
    return { waId, raw: res };
  }

  parseDataUrlBuffer(base64, fallbackMime = 'application/octet-stream', filename = '') {
    const raw = String(base64 || '').trim();
    if (!raw) return null;
    let mime = fallbackMime;
    let b64 = raw;
    const match = raw.match(/^data:([^,]*),([\s\S]*)$/i);
    if (match) {
      mime = (match[1].split(';')[0] || fallbackMime).trim().toLowerCase();
      b64 = match[2];
    }
    const baseMime = String(mime || fallbackMime).split(';')[0].trim().toLowerCase();
    const buffer = Buffer.from(b64, 'base64');
    if (!buffer.length) return null;
    const extFromFilename = filename ? path.extname(filename).replace('.', '').toLowerCase() : '';
    const isAudio = baseMime.startsWith('audio/');
    const ext = MIME_TO_EXT[baseMime] || extFromFilename || (isAudio ? 'ogg' : 'bin');
    const category = isAudio
      ? 'audio'
      : baseMime.startsWith('image/')
        ? 'image'
        : baseMime.startsWith('video/')
          ? 'video'
          : 'file';
    return { buffer, mime: baseMime, ext, filename: filename || `media.${ext}`, category };
  }

  rememberOutboundMedia(sessionName, chatId, { base64, mime, filename }) {
    const parsed = this.parseDataUrlBuffer(base64, mime || 'application/octet-stream', filename || '');
    if (!parsed) return null;
    const entry = { ...parsed, at: Date.now() };
    const key = `${sessionName}:${chatId}`;
    const now = Date.now();
    const list = (this.pendingOutboundMedia.get(key) || []).filter((item) => now - item.at < 60000);
    list.push(entry);
    this.pendingOutboundMedia.set(key, list);
    return entry;
  }

  consumeOutboundMedia(sessionName, chatId, msgType = '') {
    const now = Date.now();
    const expectedCategory =
      msgType === 'ptt' || msgType === 'audio'
        ? 'audio'
        : msgType === 'image' || msgType === 'sticker'
          ? 'image'
          : msgType === 'video'
            ? 'video'
            : '';

    const exactKey = `${sessionName}:${chatId}`;
    const exactList = (this.pendingOutboundMedia.get(exactKey) || []).filter((item) => now - item.at < 60000);
    if (exactList.length) {
      const idx = expectedCategory ? exactList.findIndex((i) => i.category === expectedCategory) : 0;
      if (idx >= 0) {
        const [picked] = exactList.splice(idx, 1);
        if (exactList.length) this.pendingOutboundMedia.set(exactKey, exactList);
        else this.pendingOutboundMedia.delete(exactKey);
        return picked;
      }
      this.pendingOutboundMedia.set(exactKey, exactList);
    } else {
      this.pendingOutboundMedia.delete(exactKey);
    }

    // Fallback for @lid vs @c.us echo JID mismatch on the same session within 15s
    const prefix = `${sessionName}:`;
    for (const [k, rawList] of this.pendingOutboundMedia.entries()) {
      if (!k.startsWith(prefix) || k === exactKey) continue;
      const list = rawList.filter((item) => now - item.at < 60000);
      const idx = list.findIndex(
        (i) => now - i.at < 15000 && (!expectedCategory || i.category === expectedCategory)
      );
      if (idx >= 0) {
        const [picked] = list.splice(idx, 1);
        if (list.length) this.pendingOutboundMedia.set(k, list);
        else this.pendingOutboundMedia.delete(k);
        return picked;
      }
      if (list.length) this.pendingOutboundMedia.set(k, list);
      else this.pendingOutboundMedia.delete(k);
    }
    return null;
  }

  saveOutboundMediaToDisk(waId, mediaEntry) {
    const safeId = String(waId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(-60);
    const fileName = `${safeId}.${mediaEntry.ext}`;
    const fullPath = path.join(MEDIA_DIR, fileName);
    if (!fs.existsSync(fullPath)) {
      fs.writeFileSync(fullPath, mediaEntry.buffer);
    }
    return {
      media_url: `/media/${fileName}`,
      media_mime: mediaEntry.mime,
      media_filename: mediaEntry.filename || fileName,
    };
  }

  async sendFile(sessionName, to, base64, filename, caption = '', actor = null) {
    const chatId = normalizeRecipient(to);
    if (actor) this.rememberPanelSender(sessionName, chatId, actor);
    this.markHumanReplyNow(sessionName, chatId);
    const outMedia = this.rememberOutboundMedia(sessionName, chatId, { base64, filename });
    const res = await this.humanSend(sessionName, chatId, { kind: 'operator', text: caption }, (client) =>
      client.sendFileFromBase64(chatId, base64, filename, caption)
    );
    const waId = typeof res?.id === 'string' ? res.id : res?.id?._serialized || null;
    if (waId && outMedia) {
      try {
        const mediaInfo = this.saveOutboundMediaToDisk(waId, outMedia);
        const existingMsg = db.getMessageByWaId(waId);
        if (existingMsg && !existingMsg.media_url) {
          db.updateMessageMedia(waId, mediaInfo);
          this.emit('message-media', { ticket_id: existingMsg.ticket_id, wa_id: waId, ...mediaInfo });
        }
      } catch {}
    }
    if (waId && actor) {
      db.setMessageSender(waId, actor);
    }
    return res;
  }

  async sendPtt(sessionName, to, base64, filename = 'audio.ogg', actor = null) {
    const chatId = normalizeRecipient(to);
    let prepared;
    try {
      prepared = remuxAudioDataUrlToOgg(base64);
    } catch (err) {
      throw new Error(`Não foi possível preparar o áudio gravado: ${err?.message || 'formato inválido'}. Tente gravar novamente.`);
    }
    if (actor) this.rememberPanelSender(sessionName, chatId, actor);
    this.markHumanReplyNow(sessionName, chatId);
    const outMedia = this.rememberOutboundMedia(sessionName, chatId, {
      base64: prepared.base64,
      mime: prepared.mime || 'audio/ogg',
      filename: prepared.filename || filename,
    });
    const res = await this.humanSend(sessionName, chatId, { kind: 'operator', indicator: 'recording' }, async (client) => {
      try {
        return typeof client.sendPttFromBase64 === 'function'
          ? await client.sendPttFromBase64(chatId, prepared.base64, prepared.filename || filename)
          : await client.sendFileFromBase64(chatId, prepared.base64, prepared.filename || filename, '');
      } catch (err) {
        const rawMsg = String(err?.message || err || '').trim();
        if (!rawMsg || rawMsg.length <= 3) {
          throw new Error(`Falha ao enviar áudio pelo WhatsApp (${rawMsg || 'formato não aceito'}). Tente gravar novamente.`);
        }
        throw err;
      }
    });
    const waId = typeof res?.id === 'string' ? res.id : res?.id?._serialized || null;
    if (waId && outMedia) {
      try {
        const mediaInfo = this.saveOutboundMediaToDisk(waId, outMedia);
        const existingMsg = db.getMessageByWaId(waId);
        if (existingMsg && !existingMsg.media_url) {
          db.updateMessageMedia(waId, mediaInfo);
          this.emit('message-media', { ticket_id: existingMsg.ticket_id, wa_id: waId, ...mediaInfo });
        }
      } catch {}
    }
    if (waId && actor) {
      db.setMessageSender(waId, actor);
    }
    return res;
  }

  async forwardMessages(fromSession, waIds, targetTicket, actor = null) {
    const ids = (Array.isArray(waIds) ? waIds : [waIds]).filter(Boolean);
    if (!ids.length) throw new Error('Nenhuma mensagem selecionada para encaminhar.');
    if (!targetTicket?.chat_id || !targetTicket?.session_name) throw new Error('Conversa de destino inválida.');

    const targetSession = targetTicket.session_name;
    const targetChatId = normalizeRecipient(targetTicket.chat_id);
    const sameSession = fromSession === targetSession;

    // 1. Native WhatsApp forward when forwarding inside the same WhatsApp account (supports audio, image, video, sticker, text)
    if (sameSession) {
      const state = this.sessions.get(fromSession);
      if (!state?.client) throw new Error(`Conta "${fromSession}" não está conectada.`);
      try {
        if (actor) {
          for (let i = 0; i < ids.length; i++) this.rememberPanelSender(targetSession, targetChatId, actor);
        }
        const res = await this.enqueue(state, async () => {
          if (typeof state.client.forwardMessagesV2 === 'function') {
            return state.client.forwardMessagesV2(targetChatId, ids);
          }
          if (typeof state.client.forwardMessage === 'function') {
            for (const id of ids) await state.client.forwardMessage(targetChatId, id);
            return [];
          }
          throw new Error('forward_unavailable');
        });
        // forwardMessagesV2 returns array of failed IDs; empty means all succeeded
        if (!Array.isArray(res) || res.length === 0) {
          return { forwarded: ids.length, mode: 'native' };
        }
      } catch {
        // Fallback below if message is too old in WA store or native forward failed
      }
    }

    // 2. Fallback / cross-account forward using locally cached media or text
    let forwarded = 0;
    for (const waId of ids) {
      const msg = db.getMessageByWaId(waId);
      if (!msg || msg.deleted) continue;
      if (msg.media_url) {
        const localPath = path.join(MEDIA_DIR, path.basename(msg.media_url));
        if (fs.existsSync(localPath)) {
          const mime = msg.media_mime || 'application/octet-stream';
          const b64 = `data:${mime};base64,${fs.readFileSync(localPath).toString('base64')}`;
          if (msg.type === 'ptt' || msg.type === 'audio' || mime.startsWith('audio/')) {
            await this.sendPtt(targetSession, targetChatId, b64, msg.media_filename || 'audio.ogg', actor);
          } else {
            const cap = ['[Imagem]', '[Áudio]', '[Vídeo]', '[Figurinha]', '[Documento]'].includes(msg.body) ? '' : msg.body || '';
            await this.sendFile(targetSession, targetChatId, b64, msg.media_filename || 'arquivo', cap, actor);
          }
          forwarded++;
          continue;
        }
      }
      if (msg.body) {
        await this.sendText(targetSession, targetChatId, msg.body, null, 'operator', actor);
        forwarded++;
      }
    }
    if (!forwarded) throw new Error('Não foi possível encaminhar a(s) mensagem(ns). Sincronize o chat e tente novamente.');
    return { forwarded, mode: 'fallback' };
  }

  async reactToMessage(sessionName, waId, reaction) {
    const state = this.sessions.get(sessionName);
    if (!state?.client) throw new Error(`Conta "${sessionName}" não está conectada.`);
    const clean = String(reaction || '').trim();
    await this.enqueue(state, async () => {
      if (typeof state.client.sendReactionToMessage !== 'function') {
        throw new Error('Reações não suportadas nesta sessão.');
      }
      await state.client.sendReactionToMessage(waId, clean ? clean : false);
    });
    const updated = db.updateMessageReaction(waId, clean);
    if (updated) {
      this.emit('message-reaction', { wa_id: waId, ticket_id: updated.ticket_id, reaction: clean });
    }
    return updated;
  }

  async deleteMessage(sessionName, chatId, waId, { forEveryone = false, actor = null } = {}) {
    const state = this.sessions.get(sessionName);
    if (!state?.client) throw new Error(`Conta "${sessionName}" não está conectada.`);
    const targetChat = normalizeRecipient(chatId);
    const originalMsg = db.getMessageByWaId(waId);
    const ticket = originalMsg?.ticket_id ? db.getTicketById(originalMsg.ticket_id) : null;
    const cfg = db.getSessionConfig(sessionName);
    const scope = forEveryone ? 'everyone' : 'me';

    // Guard against async race condition where WhatsApp fires onRevokedMessage before client.deleteMessage resolves
    this.pendingPanelDeletes.add(waId);
    try {
      await this.enqueue(state, async () => {
        if (typeof state.client.deleteMessage !== 'function') {
          if (!forEveryone) return;
          throw new Error('Exclusão não suportada nesta sessão.');
        }
        try {
          await state.client.deleteMessage(targetChat, [waId], !forEveryone, true);
        } catch (firstErr) {
          // Reload recent messages in WhatsApp Web store and retry once (common when deleting older cached messages)
          try {
            if (typeof state.client.getMessages === 'function') {
              await state.client.getMessages(targetChat, { count: 30 }).catch(() => {});
            }
            await state.client.deleteMessage(targetChat, [waId], !forEveryone, true);
          } catch (secondErr) {
            if (!forEveryone) {
              // "Apagar para mim": never block local removal + audit trail if WhatsApp Web store didn't hold the msg
              console.warn('[deleteMessage-local-fallback]', sessionName, waId, secondErr?.message || firstErr?.message || '');
              return;
            }
            console.error('[deleteMessage-everyone-err]', sessionName, waId, secondErr?.message || firstErr?.message || '');
            throw new Error('O WhatsApp não permitiu apagar para todos (mensagem antiga ou indisponível). Tente Apagar para mim.');
          }
        }
      });
    } finally {
      setTimeout(() => this.pendingPanelDeletes.delete(waId), 12000);
    }

    const updated = db.markMessageDeleted(waId, { actor, scope });
    const auditLog = db.createAuditLog({
      action: forEveryone ? 'message_delete_everyone' : 'message_delete_me',
      actor_user_id: actor?.id || null,
      actor_name: actor?.name || actor?.email || 'Desconhecido',
      actor_email: actor?.email || '',
      actor_role: actor?.role || '',
      session_name: sessionName,
      session_label: cfg?.label || sessionName,
      ticket_id: ticket?.id || updated?.ticket_id || null,
      chat_id: targetChat,
      contact_name: ticket?.contact_name || '',
      contact_phone: ticket?.contact_phone || '',
      wa_id: waId,
      message_type: originalMsg?.type || 'chat',
      original_body: originalMsg?.body || '',
      original_media_url: originalMsg?.media_url || null,
      original_media_mime: originalMsg?.media_mime || null,
      original_media_filename: originalMsg?.media_filename || null,
      original_from_me: Boolean(originalMsg?.from_me),
      original_sender_name: originalMsg?.sent_by_user_name || originalMsg?.sender_name || '',
      original_timestamp: originalMsg?.timestamp || 0,
      delete_scope: scope,
    });

    if (updated) {
      this.emit('message-deleted', { wa_id: waId, ticket_id: updated.ticket_id, message: updated });
      const freshTicket = db.getTicketById(updated.ticket_id);
      if (freshTicket) this.emit('ticket-update', freshTicket);
    }
    if (auditLog) {
      this.emit('audit-alert', { audit: auditLog });
    }
    return { message: updated, audit: auditLog };
  }

  handleRemoteRevoke(sessionName, ev) {
    try {
      const refId =
        typeof ev?.refId === 'string'
          ? ev.refId
          : ev?.refId?._serialized || (ev?.refId != null ? String(ev.refId) : '');
      if (!refId || this.pendingPanelDeletes.has(refId)) return;

      const originalMsg = db.getMessageByWaId(refId);
      if (!originalMsg || originalMsg.deleted) return; // already logged or unknown

      const ticket = originalMsg.ticket_id ? db.getTicketById(originalMsg.ticket_id) : null;
      const cfg = db.getSessionConfig(sessionName);
      const actorName = originalMsg.from_me
        ? 'Celular WhatsApp (aparelho físico)'
        : ticket?.contact_name || originalMsg.sender_name || 'Contato (WhatsApp)';

      const updated = db.markMessageDeleted(refId, {
        actor: { id: null, name: actorName, email: '' },
        scope: 'remote',
      });
      const auditLog = db.createAuditLog({
        action: 'message_revoked_remote',
        actor_user_id: null,
        actor_name: actorName,
        actor_email: '',
        actor_role: originalMsg.from_me ? 'device' : 'contact',
        session_name: sessionName,
        session_label: cfg?.label || sessionName,
        ticket_id: ticket?.id || updated?.ticket_id || null,
        chat_id: originalMsg.chat_id || '',
        contact_name: ticket?.contact_name || '',
        contact_phone: ticket?.contact_phone || '',
        wa_id: refId,
        message_type: originalMsg.type || 'chat',
        original_body: originalMsg.body || '',
        original_media_url: originalMsg.media_url || null,
        original_media_mime: originalMsg.media_mime || null,
        original_media_filename: originalMsg.media_filename || null,
        original_from_me: Boolean(originalMsg.from_me),
        original_sender_name: originalMsg.sent_by_user_name || originalMsg.sender_name || '',
        original_timestamp: originalMsg.timestamp || 0,
        delete_scope: 'remote',
      });

      if (updated) {
        this.emit('message-deleted', { wa_id: refId, ticket_id: updated.ticket_id, message: updated });
        const freshTicket = db.getTicketById(updated.ticket_id);
        if (freshTicket) this.emit('ticket-update', freshTicket);
      }
      if (auditLog) {
        this.emit('audit-alert', { audit: auditLog });
      }
    } catch {}
  }

  normalizePresenceState(raw) {
    const s = String(raw || '').toLowerCase().trim();
    if (s === 'typing' || s === 'composing') return 'composing';
    if (s === 'recording' || s === 'recording_audio' || s === 'ptt' || s === 'audio') return 'recording';
    if (s === 'available' || s === 'online' || s === 'paused') return 'available';
    if (s === 'unavailable' || s === 'offline') return 'unavailable';
    return s;
  }

  collectPresenceJids(ticket) {
    const jids = new Set();
    if (!ticket) return [];
    if (ticket.chat_id) jids.add(ticket.chat_id);
    if (!ticket.is_group && ticket.contact_phone) {
      const digits = String(ticket.contact_phone).replace(/\D/g, '');
      if (digits.length >= 8 && digits.length <= 15) {
        jids.add(`${digits}@c.us`);
        if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
          jids.add(`${digits.slice(0, 4)}${digits.slice(5)}@c.us`);
        } else if (digits.startsWith('55') && digits.length === 12) {
          jids.add(`${digits.slice(0, 4)}9${digits.slice(4)}@c.us`);
        }
      }
    }
    return Array.from(jids);
  }

  async subscribePresence(ticket, { force = false } = {}) {
    if (!ticket?.session_name) return;
    const s = this.sessions.get(ticket.session_name);
    if (!s?.client || typeof s.client.subscribePresence !== 'function') return;
    const now = Date.now();
    const candidates = this.collectPresenceJids(ticket).filter((jid) => {
      const k = `${ticket.session_name}:${jid}`;
      if (!force && now - (this.presenceSubscribed.get(k) || 0) < 10 * 60 * 1000) return false;
      this.presenceSubscribed.set(k, now);
      return true;
    });
    if (!candidates.length) return;
    try {
      await s.client.subscribePresence(candidates.length === 1 ? candidates[0] : candidates);
    } catch {
      for (const jid of candidates) {
        await s.client.subscribePresence(jid).catch(() => {});
      }
    }
  }

  async subscribeRecentPresences(sessionName, limit = 40) {
    const s = this.sessions.get(sessionName);
    if (!s?.client || typeof s.client.subscribePresence !== 'function') return;
    try {
      const recent = db.listTickets({ sessionName }).slice(0, limit);
      const now = Date.now();
      const jids = [];
      for (const tk of recent) {
        for (const jid of this.collectPresenceJids(tk)) {
          const k = `${sessionName}:${jid}`;
          if (now - (this.presenceSubscribed.get(k) || 0) < 10 * 60 * 1000) continue;
          this.presenceSubscribed.set(k, now);
          jids.push(jid);
        }
      }
      // Gentle batches so WhatsApp streams live "digitando..." for all visible conversations
      for (let i = 0; i < jids.length; i += 15) {
        const chunk = jids.slice(i, i + 15);
        await s.client.subscribePresence(chunk).catch(() => {});
        if (i + 15 < jids.length) await sleep(350);
      }
    } catch {}
  }

  handlePresenceEvent(sessionName, ev) {
    try {
      const rawId =
        typeof ev?.id === 'string'
          ? ev.id
          : ev?.id?._serialized || (ev?.id?.user && ev?.id?.server ? `${ev.id.user}@${ev.id.server}` : '');
      if (!rawId) return;
      const isGroup = Boolean(ev?.isGroup || rawId.endsWith('@g.us'));
      let state = this.normalizePresenceState(ev?.state);
      let participantName = '';

      if (isGroup && Array.isArray(ev?.participants)) {
        const activeP = ev.participants.find((p) => {
          const ps = this.normalizePresenceState(p?.state);
          return ps === 'composing' || ps === 'recording';
        });
        if (activeP) {
          state = this.normalizePresenceState(activeP.state);
          participantName = activeP.shortName || '';
        } else if (state !== 'composing' && state !== 'recording') {
          state = 'available';
        }
      }

      const matched = db.findTicketForPresence(sessionName, rawId);
      const isOnline = Boolean(ev?.isOnline || state === 'available' || state === 'composing' || state === 'recording');

      console.log(
        '[presence]',
        sessionName,
        JSON.stringify({
          rawId,
          rawState: ev?.state || '',
          state,
          isOnline,
          ticketId: matched?.id || null,
          participant: participantName || undefined,
        })
      );

      this.emit('presence', {
        session: sessionName,
        chat_id: matched?.chat_id || rawId,
        raw_chat_id: rawId,
        ticket_id: matched?.id || null,
        state,
        isOnline,
        participantName,
        isGroup,
      });
    } catch {}
  }

  // ---------- auto-reply bookkeeping ----------
  noteAutoSent(sessionName, chatId, text) {
    const key = `${sessionName}:${chatId}`;
    const list = (this.autoMarks.get(key) || []).filter((m) => Date.now() - m.at < 10 * 60 * 1000);
    list.push({ text: normalizeText(text), at: Date.now() });
    this.autoMarks.set(key, list);
  }

  // true when this outgoing message is one the robot just sent (so it is NOT a human reply)
  consumeAutoMark(sessionName, chatId, body) {
    const target = normalizeText(body);
    const now = Date.now();
    const key = `${sessionName}:${chatId}`;
    const list = this.autoMarks.get(key);
    if (list?.length) {
      const idx = list.findIndex((m) => m.text === target && now - m.at < 10 * 60 * 1000);
      if (idx >= 0) {
        list.splice(idx, 1);
        return true;
      }
    }
    // Fallback for @lid vs @c.us echo mismatch on the same session within 30s
    const prefix = `${sessionName}:`;
    for (const [k, rawList] of this.autoMarks.entries()) {
      if (!k.startsWith(prefix) || k === key || !rawList?.length) continue;
      const idx = rawList.findIndex((m) => m.text === target && now - m.at < 30 * 1000);
      if (idx >= 0) {
        rawList.splice(idx, 1);
        return true;
      }
    }
    return false;
  }

  async evaluateAutoRules(state, ticket, message) {
    const sessionName = state.name;
    if (ticket.is_group) return;
    if (!AUTO_ELIGIBLE_TYPES.has(message.type || 'chat')) return;

    const msgTs = message.timestamp ? message.timestamp * 1000 : Date.now();
    if (Date.now() - msgTs > BACKLOG_LIMIT_MS) return; // old backlog delivered after a restart: stay quiet

    const cfg = db.getSessionConfig(sessionName);
    if (!cfg || !cfg.auto_reply_enabled) return;

    const now = Date.now();
    const pauseMs = (cfg?.human_pause_minutes ?? 60) * 60 * 1000;
    if (ticket.last_human_reply_at && now - ticket.last_human_reply_at < pauseMs) return; // a person is handling this chat

    state.autoLog = (state.autoLog || []).filter((t) => now - t < 60 * 60 * 1000);
    if (state.autoLog.length >= (cfg?.max_auto_per_hour ?? 40)) {
      if (!state.capWarnedAt || now - state.capWarnedAt > 15 * 60 * 1000) {
        state.capWarnedAt = now;
        this.emit('alert', {
          session: sessionName,
          level: 'warn',
          message: `⏱️ ${cfg?.label || sessionName}: limite de respostas automáticas por hora atingido (proteção anti-banimento)`,
        });
      }
      return;
    }

    const loopKey = `${sessionName}:${ticket.chat_id}`;
    const recent = (this.chatAutoLog.get(loopKey) || []).filter((t) => now - t < 10 * 60 * 1000);
    if (recent.length >= 4) return; // anti-loop (e.g. two robots talking to each other)

    const rules = db.listAutoRules().filter((r) => r.active && (r.session_name === '*' || r.session_name === sessionName));
    if (!rules.length) return;

    const body = extractBodyText(message);
    let matched = null;

    if ((message.type || 'chat') === 'chat') {
      matched = rules.find((r) => r.rule_type === 'keyword' && matchesKeywords(body, r.trigger_keywords)) || null;
    }
    if (!matched) {
      matched =
        rules.find((r) => {
          if (r.rule_type !== 'off_hours' || !isWithinHours(r.start_hour, r.end_hour)) return false;
          const cd = (r.cooldown_minutes || 60) * 60 * 1000;
          return !ticket.last_auto_reply_at || now - ticket.last_auto_reply_at >= cd;
        }) || null;
    }
    if (!matched) {
      matched =
        rules.find((r) => {
          if (r.rule_type !== 'welcome') return false;
          const cd = (r.cooldown_minutes || 60) * 60 * 1000;
          return !ticket.last_auto_reply_at || now - ticket.last_auto_reply_at >= cd;
        }) || null;
    }
    if (!matched) return;

    // Flag the ticket FIRST (emergencies must reach the operators instantly, even while the robot is "typing").
    const patch = { last_auto_reply_at: now };
    if (matched.set_priority) patch.priority = matched.set_priority;
    let updated = db.updateTicket(ticket.id, patch);
    if (matched.set_tag_id) updated = db.setTicketTag(ticket.id, matched.set_tag_id, true);
    this.emit('ticket-update', updated);

    const text = applyVars(matched.reply_text, updated);
    state.autoLog.push(now);
    recent.push(now);
    this.chatAutoLog.set(loopKey, recent);
    this.noteAutoSent(sessionName, ticket.chat_id, text);

    try {
      await this.sendText(sessionName, ticket.chat_id, text, null, 'auto');
    } catch {
      // non-fatal
    }
  }

  // ---------- ingest ----------
  async ingestMessage(state, message, { isRealtime = true } = {}) {
    if (!message) return null;
    const sessionName = state.name;
    const client = state.client;
    const chatId = extractChatId(message);
    if (isIgnoredChatId(chatId)) return null;
    if (SKIP_INGEST_TYPES.has(message.type)) return null;

    const isGroup = Boolean(message.isGroupMsg || chatId.endsWith('@g.us'));
    const cfg = db.getSessionConfig(sessionName);
    if (isGroup && (cfg ? cfg.ignore_groups : 1)) return null;

    const waId = extractWaId(message);
    if (this.mergedHdWaIds.has(waId)) return null;
    if (isRealtime) {
      const key = `${sessionName}:${waId}`;
      if (this.seenWaIds.has(key)) return null;
      this.seenWaIds.add(key);
      if (this.seenWaIds.size > 3000) this.seenWaIds.delete(this.seenWaIds.values().next().value);
    }

    const fromMe = Boolean(message.fromMe);
    const senderName = message.sender?.pushname || message.sender?.name || message.sender?.formattedName || message.notifyName || '';
    const contactName = isGroup
      ? message.chat?.name || message.chat?.formattedTitle || message.chat?.groupMetadata?.subject || message.chat?.contact?.name || ''
      : fromMe
        ? message.chat?.contact?.name || message.chat?.name || ''
        : senderName;

    const body = extractBodyText(message);
    const ts = message.timestamp ? message.timestamp * 1000 : Date.now();

    // Merge WhatsApp HD dual-upload child image/video into its original SD bubble instead of duplicating
    if (message.type === 'image' || message.type === 'video') {
      const hdParent = this.findHdUpgradeParent(sessionName, chatId, message, ts);
      if (hdParent) {
        this.mergedHdWaIds.add(waId);
        if (this.mergedHdWaIds.size > 3000) this.mergedHdWaIds.delete(this.mergedHdWaIds.values().next().value);
        if (client) {
          this.hydrateMediaAsync(client, message, waId, hdParent.ticketId, hdParent.waId);
        }
        return null;
      }
    }

    const { ticket } = db.upsertTicketFromChat({
      sessionName,
      chatId,
      contactName,
      isGroup,
      lastMessageText: body,
      lastMessageAt: ts,
      incrementUnread: isRealtime && !fromMe,
      isOutbound: fromMe,
    });

    // A message sent by a person (from the phone itself or from this panel) pauses the robot for that chat.
    // A message sent by the automatic rules is attributed to BOT_SENDER and does NOT pause the robot.
    let panelSender = null;
    if (fromMe && isRealtime) {
      const isAutoEcho = this.consumeAutoMark(sessionName, chatId, body);
      if (isAutoEcho) {
        panelSender = BOT_SENDER;
      } else {
        const hadAuto = Number(ticket.last_auto_reply_at || 0) > Number(ticket.last_human_reply_at || 0);
        const updatedTk = db.updateTicket(ticket.id, { last_human_reply_at: ts });
        if (hadAuto && updatedTk) this.emit('ticket-update', updatedTk);
        panelSender = this.consumePanelSender(sessionName, chatId);
      }
    }

    // Never block text delivery on slow CDN decryptFile: emit immediately and hydrate media in background
    const quotedWaId = typeof message.quotedMsgId === 'string' ? message.quotedMsgId : message.quotedMsgId?._serialized || null;
    const quotedBody = message.quotedMsg ? extractBodyText(message.quotedMsg).slice(0, 160) : null;

    // Check if media file is already cached on disk (instant, synchronous)
    let mediaInfo = {};
    if (isMediaMessage(message)) {
      const mime = (message.mimetype || 'application/octet-stream').toLowerCase();
      const baseMime = mime.split(';')[0].trim();
      const extFromFilename = message.filename ? path.extname(message.filename).replace('.', '') : '';
      const ext = MIME_TO_EXT[mime] || MIME_TO_EXT[baseMime] || extFromFilename || 'bin';
      const safeId = waId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(-60);
      const fileName = `${safeId}.${ext}`;
      if (fs.existsSync(path.join(MEDIA_DIR, fileName))) {
        mediaInfo = { media_url: `/media/${fileName}`, media_mime: baseMime, media_filename: message.filename || fileName };
      } else if (fromMe && isRealtime) {
        const outMedia = this.consumeOutboundMedia(sessionName, chatId, message.type);
        if (outMedia) {
          try {
            mediaInfo = this.saveOutboundMediaToDisk(waId, outMedia);
          } catch {}
        }
      }
      if (!mediaInfo.media_url && (message.type === 'ptt' || message.type === 'audio')) {
        const oggName = `${safeId}.ogg`;
        if (fs.existsSync(path.join(MEDIA_DIR, oggName))) {
          mediaInfo = { media_url: `/media/${oggName}`, media_mime: 'audio/ogg', media_filename: message.filename || oggName };
        }
      }
    }

    let saved = db.saveMessage({
      wa_id: waId,
      ticket_id: ticket.id,
      session_name: sessionName,
      chat_id: chatId,
      from_me: fromMe,
      sender_name: senderName,
      type: message.type || 'chat',
      body,
      ...mediaInfo,
      quoted_wa_id: quotedWaId,
      quoted_body: quotedBody,
      ack: typeof message.ack === 'number' ? message.ack : fromMe ? 1 : 0,
      timestamp: ts,
    });

    if (panelSender && !saved.sent_by_user_name) {
      saved = db.setMessageSender(waId, panelSender) || saved;
    }

    if (message.type === 'image' || message.type === 'video') {
      this.rememberMediaMeta(sessionName, chatId, message.type, {
        waId,
        ticketId: ticket.id,
        fromMe,
        ts,
        ...this.extractMediaMeta(message),
      });
    }

    const formattedMsg = { ...saved, from_me: Boolean(saved.from_me), deleted: Boolean(saved.deleted) };
    let matchedBalloons = [];
    if (!fromMe && formattedMsg.body) {
      try {
        matchedBalloons = db.autoRouteTicketToBalloons(ticket.id, formattedMsg.body, formattedMsg) || [];
      } catch {}
    }
    const freshTicket = db.getTicketById(ticket.id);
    if (isRealtime && matchedBalloons.length > 0) {
      try { this.emit('balloons-updated', { balloonIds: matchedBalloons.map((b) => b.id), ticketId: ticket.id }); } catch {}
    }

    if (client && isMediaMessage(message) && !formattedMsg.media_url) {
      this.hydrateMediaAsync(client, message, waId, ticket.id);
    }

    if (isRealtime) {
      this.emit('message', { ticket: freshTicket, message: formattedMsg });
      this.dispatchWebhooks('message', { ticket: freshTicket, message: formattedMsg });
      if (client) {
        this.resolveChatName(freshTicket).catch(() => {});
        if (!fromMe) this.subscribePresence(freshTicket).catch(() => {});
      }
      if (!freshTicket.avatar_url && client) {
        const thumb = message.sender?.profilePicThumbObj || message.chat?.contact?.profilePicThumbObj || null;
        this.ensureAvatar(freshTicket, thumb).catch(() => {});
      }
      if (!fromMe && client) {
        this.evaluateAutoRules(state, freshTicket, message).catch(() => {});
      }
    }

    return { ticket: freshTicket, message: formattedMsg };
  }

  async syncInitialChats(sessionName, client) {
    let chatsCount = 0;
    let contactsCount = 0;
    try {
      const cfg = db.getSessionConfig(sessionName);
      const ignoreGroups = cfg ? Boolean(cfg.ignore_groups) : true;
      const thumbMap = new Map();
      const contactNameById = new Map();
      const contactNameByPhone = new Map();

      // 1. Sync ALL WhatsApp contacts (agenda + WhatsApp contacts)
      // Prefer fast direct read from WPP.contact.list() / ContactStore, falling back to client.getAllContacts()
      try {
        let rawContacts = [];
        let debugInfo = {};
        if (client?.page && typeof client.page.evaluate === 'function') {
          const evalRes = await client.page.evaluate(async () => {
            let models = [];
            let source = 'none';
            try {
              if (window.WPP?.contact && typeof window.WPP.contact.list === 'function') {
                models = await window.WPP.contact.list();
                source = 'WPP.contact.list';
              }
            } catch {}
            if (!models || !models.length) {
              const store = window.WPP?.whatsapp?.ContactStore;
              if (store) {
                models =
                  typeof store.getModelsArray === 'function'
                    ? store.getModelsArray()
                    : Array.isArray(store._models)
                      ? store._models
                      : Array.isArray(store.models)
                        ? store.models
                        : [];
                source = 'ContactStore';
              }
            }
            const asBool = (obj, prop) => {
              try {
                const v = obj[prop];
                return typeof v === 'function' ? Boolean(v.call(obj)) : Boolean(v);
              } catch {
                return false;
              }
            };
            const out = [];
            for (const ct of models || []) {
              if (!ct) continue;
              const id =
                typeof ct.id === 'string'
                  ? ct.id
                  : ct.id?._serialized || (ct.id?.user && ct.id?.server ? `${ct.id.user}@${ct.id.server}` : '');
              if (!id) continue;
              const pnRaw =
                (typeof ct.pnForLid === 'string' ? ct.pnForLid : ct.pnForLid?.user || ct.pnForLid?._serialized) ||
                (typeof ct.phoneNumber === 'string' ? ct.phoneNumber : ct.phoneNumber?.user || ct.phoneNumber?._serialized) ||
                ct.formattedPhone ||
                (ct.id?.server === 'c.us' ? ct.id.user : '');
              const agendaName = typeof ct.name === 'string' ? ct.name.trim() : '';
              out.push({
                id,
                name: String(agendaName || ct.verifiedName || ct.pushname || ct.shortName || ct.formattedName || ct.displayName || '').trim(),
                phone: String(pnRaw || '').replace(/\D/g, ''),
                isMe: asBool(ct, 'isMe'),
                isPSA: asBool(ct, 'isPSA'),
                isMyContact: asBool(ct, 'isMyContact') || Boolean(agendaName),
                isBusiness: asBool(ct, 'isBusiness') || asBool(ct, 'isEnterprise'),
              });
            }
            return {
              source,
              totalModels: (models || []).length,
              hasWPP: Boolean(window.WPP),
              out,
            };
          });
          rawContacts = evalRes?.out || [];
          debugInfo = { source: evalRes?.source, totalModels: evalRes?.totalModels, hasWPP: evalRes?.hasWPP };
        }
        if ((!rawContacts || !rawContacts.length) && typeof client.getAllContacts === 'function') {
          rawContacts = await client.getAllContacts();
          debugInfo.fallbackGetAll = (rawContacts || []).length;
        }

        const toSave = [];
        const savedKeys = new Set();
        for (const ct of rawContacts || []) {
          if (!ct || ct.isMe || ct.isPSA) continue;
          const cid =
            typeof ct.id === 'string'
              ? ct.id
              : ct.id?._serialized || (ct.id?.user && ct.id?.server ? `${ct.id.user}@${ct.id.server}` : '');
          if (!cid || isIgnoredChatId(cid) || cid.endsWith('@g.us')) continue;

          const rawDigits = cid.split('@')[0].replace(/\D/g, '');
          const isLid = cid.endsWith('@lid');
          const phone = String(ct.phone || (isLid ? '' : rawDigits)).replace(/\D/g, '');
          const cleanName = String(ct.name || ct.verifiedName || ct.pushname || ct.shortName || ct.formattedName || '').trim();
          const isGoodName = cleanName && !cleanName.includes('@') && cleanName !== rawDigits;

          if (isGoodName) {
            contactNameById.set(cid, cleanName);
            if (phone) contactNameByPhone.set(phone, cleanName);
          }
          if (ct.profilePicThumbObj) thumbMap.set(cid, ct.profilePicThumbObj);

          // Save all real WhatsApp contacts (named agenda/pushname contacts or valid @c.us phone numbers)
          if (ct.isMyContact || isGoodName || (!isLid && phone.length >= 8)) {
            if (!savedKeys.has(cid)) {
              savedKeys.add(cid);
              toSave.push({
                chat_id: cid,
                name: isGoodName ? cleanName : phone,
                phone,
                is_my_contact: Boolean(ct.isMyContact),
                is_business: Boolean(ct.isBusiness || ct.isEnterprise),
              });
            }
          }
        }
        contactsCount = db.upsertContactsBatch(sessionName, toSave);
        console.log('[sync-contacts]', sessionName, JSON.stringify({ ...debugInfo, rawLen: (rawContacts || []).length, saved: contactsCount, sample: rawContacts?.[0] ? { id: rawContacts[0].id, name: rawContacts[0].name, phone: rawContacts[0].phone } : null }));
      } catch (err) {
        console.error('[sync-contacts-err]', sessionName, err?.message || err);
      }

      // 2. Sync ALL conversations (no 3-day cutoff, no 60-chat cap!)
      const chats = await client.listChats();
      const nameByChat = new Map();
      for (const c of chats || []) {
        const cid = typeof c.id === 'string' ? c.id : c.id?._serialized;
        if (!cid || isIgnoredChatId(cid)) continue;
        const resolved =
          c.name ||
          c.formattedTitle ||
          c.groupMetadata?.subject ||
          c.contact?.name ||
          c.contact?.pushname ||
          contactNameById.get(cid) ||
          '';
        if (resolved && !String(resolved).includes('@')) nameByChat.set(cid, resolved);
        if (c.contact?.profilePicThumbObj) thumbMap.set(cid, c.contact.profilePicThumbObj);
      }

      db.runInTransaction(() => {
        // Repair any existing tickets (groups or @lid contacts) whose contact_name fell back to raw ID
        for (const existing of db.listTickets({ sessionName })) {
          const cur = String(existing.contact_name || '');
          const rawId = String(existing.chat_id || '').split('@')[0];
          const bestName =
            nameByChat.get(existing.chat_id) ||
            contactNameById.get(existing.chat_id) ||
            (existing.contact_phone ? contactNameByPhone.get(existing.contact_phone) : '');
          if ((!cur || cur.includes('@') || cur === existing.contact_phone || cur === rawId) && bestName) {
            db.updateTicket(existing.id, { contact_name: bestName });
          }
        }

        for (const c of chats || []) {
          const chatId = typeof c.id === 'string' ? c.id : c.id?._serialized;
          if (!chatId || isIgnoredChatId(chatId)) continue;
          const isGroup = Boolean(c.isGroup || chatId.endsWith('@g.us'));
          if (isGroup && ignoreGroups) continue;

          const unread = Number(c.unreadCount || 0);
          const ts = c.t ? c.t * 1000 : 0;
          const lastMsgObj = c.lastMessage || (Array.isArray(c.msgs) && c.msgs.length ? c.msgs[c.msgs.length - 1] : null);
          const lastPreview = lastMsgObj ? extractBodyText(lastMsgObj) : '';
          const phoneDigits = !isGroup && chatId.endsWith('@c.us') ? chatId.split('@')[0].replace(/\D/g, '') : '';
          const name = nameByChat.get(chatId) || contactNameById.get(chatId) || (phoneDigits ? contactNameByPhone.get(phoneDigits) : '') || '';

          const { ticket, isNew } = db.upsertTicketFromChat({
            sessionName,
            chatId,
            contactName: name,
            isGroup,
            lastMessageText: lastPreview,
            lastMessageAt: ts,
            incrementUnread: false,
            isOutbound: false,
          });
          if (isNew) {
            db.updateTicket(ticket.id, { status: unread > 0 ? 'waiting' : 'resolved', unread_count: unread });
          } else if (unread !== ticket.unread_count && unread > ticket.unread_count) {
            db.updateTicket(ticket.id, { unread_count: unread });
          }
          chatsCount++;
        }
      });

      console.log(`[sync] ${sessionName}: ${chatsCount} conversas e ${contactsCount} contatos sincronizados`);
      this.emit('tickets-refresh', { sessionName, chatsCount, contactsCount });
      this.backfillAvatars(sessionName, thumbMap).catch(() => {});
      this.subscribeRecentPresences(sessionName, 50).catch(() => {});
      this.prefetchRecentChatMessages(sessionName, 10).catch(() => {});
    } catch {}
    return { chatsCount, contactsCount };
  }

  async prefetchRecentChatMessages(sessionName, limit = 10) {
    const s = this.sessions.get(sessionName);
    if (!s?.client) return;
    try {
      const recent = db.listTickets({ sessionName }).slice(0, limit);
      for (const tk of recent) {
        if (!s.client) break;
        const existingCount = db.db.prepare('SELECT COUNT(*) AS c FROM messages WHERE ticket_id = ?').get(tk.id)?.c || 0;
        if (existingCount > 0) continue;
        try {
          const msgs = await s.client.getMessages(tk.chat_id, { count: 12 });
          for (const m of msgs || []) {
            await this.ingestMessage(s, m, { isRealtime: false });
          }
        } catch {}
        await sleep(300);
      }
    } catch {}
  }

  async syncTicketMessages(ticket, count = 25) {
    const s = this.sessions.get(ticket.session_name);
    if (!s || !s.client) return db.listMessagesByTicket(ticket.id);
    this.resolveChatName(ticket).catch(() => {});
    if (!ticket.avatar_url) this.ensureAvatar(ticket).catch(() => {});
    try {
      const msgs = await s.client.getMessages(ticket.chat_id, { count });
      for (const m of msgs || []) {
        await this.ingestMessage(s, m, { isRealtime: false });
      }
      await s.client.sendSeen(ticket.chat_id).catch(() => {});
    } catch {}
    return db.listMessagesByTicket(ticket.id);
  }

  // ---------- sessions ----------
  isPathInsideTokensDir(tokenPath) {
    if (!tokenPath) return false;
    const root = path.resolve(TOKENS_DIR);
    const target = path.resolve(tokenPath);
    if (process.platform === 'win32') {
      return target.toLowerCase().startsWith((root + path.sep).toLowerCase());
    }
    return target.startsWith(root + path.sep);
  }

  clearRetryTimer(state) {
    if (state?.retryTimer) {
      clearTimeout(state.retryTimer);
      state.retryTimer = null;
    }
  }

  async closeClientSafely(state, timeoutMs = 5000) {
    if (!state || !state.client) return;
    const client = state.client;
    state.client = null;
    const browserProc = (() => {
      try {
        return client?.page?.browser?.()?.process?.() || null;
      } catch {
        return null;
      }
    })();
    try {
      await Promise.race([
        Promise.resolve().then(() => client.close()).catch(() => {}),
        sleep(timeoutMs),
      ]);
    } catch {}
    if (browserProc && !browserProc.killed && browserProc.exitCode == null) {
      try { browserProc.kill('SIGKILL'); } catch {}
    }
  }

  removeStaleProfileLocks(tokenPath) {
    if (!this.isPathInsideTokensDir(tokenPath) || !fs.existsSync(tokenPath)) return [];
    const removed = [];
    for (const file of PROFILE_LOCK_FILES) {
      const full = path.join(tokenPath, file);
      try {
        if (fs.existsSync(full)) {
          fs.rmSync(full, { force: true, maxRetries: 6, retryDelay: 200 });
          if (!fs.existsSync(full)) removed.push(file);
        }
      } catch {}
    }
    return removed;
  }

  async cleanupSessionBrowserLock(tokenPath) {
    if (!this.isPathInsideTokensDir(tokenPath)) return { killed: 0, removedLocks: [] };
    const killed = await this.killLockedChromeForDir(tokenPath);
    if (killed > 0) {
      console.log(`[browser-cleanup] Encerrado(s) ${killed} processo(s) Chrome órfão(s) em ${tokenPath}`);
      await sleep(300);
    }
    const removedLocks = this.removeStaleProfileLocks(tokenPath);
    if (removedLocks.length > 0) {
      console.log(`[browser-cleanup] Lock(s) antigo(s) removido(s) de ${tokenPath}: ${removedLocks.join(', ')}`);
    }
    return { killed, removedLocks };
  }

  async startSession(rawName, options = {}, meta = {}) {
    const name = sanitizeName(rawName);
    if (!name) throw new Error('Informe um identificador válido para o celular/sessão.');
    this.deletedSessions.delete(name);
    const existing = this.sessions.get(name);
    if (existing && existing.status !== 'closed' && existing.status !== 'error') {
      throw new Error(`O celular/sessão "${name}" já está ativo ou iniciando.`);
    }
    if (existing) this.clearRetryTimer(existing);

    // Only persist what was explicitly provided (never wipe saved settings on reconnect).
    const patch = {};
    for (const key of ['label', 'condo_id', 'auto_reply_enabled', 'ignore_groups', 'max_auto_per_hour', 'human_pause_minutes']) {
      if (options[key] !== undefined) patch[key] = options[key];
    }
    db.upsertSessionConfig(name, patch);

    const attempts = meta.attempts || 0;
    const state = {
      name,
      status: 'starting',
      health: meta.auto ? 'reconnecting' : 'starting',
      healthMessage: meta.auto ? 'Reconectando automaticamente...' : '',
      socketState: null,
      qr: null,
      qrAttempts: 0,
      loading: null,
      headless: options.headless !== false,
      hostDevice: null,
      client: null,
      error: null,
      createdAt: new Date().toISOString(),
      queue: Promise.resolve(),
      lastSendAt: 0,
      autoLog: [],
      failCount: 0,
      deadCount: 0,
      reconnectAttempts: attempts,
      reconnecting: false,
      manualClose: false,
      checking: false,
      retryTimer: null,
    };

    this.sessions.set(name, state);
    this.broadcastSessions();
    this.startWatchdog();

    this.launchSessionBrowser(state, { auto: Boolean(meta.auto), attempts }).catch(() => {});

    return this.serializeSession(state);
  }

  async launchSessionBrowser(state, { auto = false, attempts = 0 } = {}) {
    const name = state.name;
    const userDataDir = path.join(TOKENS_DIR, name);

    try {
      let client = null;
      for (let healAttempt = 0; healAttempt <= 2; healAttempt++) {
        if (state.manualClose || this.sessions.get(name) !== state) return;
        await this.cleanupSessionBrowserLock(userDataDir);
        if (state.manualClose || this.sessions.get(name) !== state) return;

        try {
          client = await wppconnect.create({
            session: name,
            headless: state.headless,
            useChrome: true,
            logQR: false,
            autoClose: 0,
            disableWelcome: true,
            updatesLog: false,
            folderNameToken: TOKENS_DIR,
            puppeteerOptions: {
              userDataDir,
              args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-gpu',
                '--disable-extensions',
                '--no-first-run',
                '--disable-background-mode',
                '--no-default-browser-check',
                '--use-fake-ui-for-media-stream',
                '--use-fake-device-for-media-stream',
              ],
            },
            catchQR: (base64Qrimg, _asciiQR, qrAttempts) => {
              state.qr = base64Qrimg;
              state.qrAttempts = qrAttempts;
              state.status = 'qr';
              if (auto) {
                this.markHealth(state, 'offline', 'Sessão expirada: leia o QR Code novamente na aba Celulares');
              } else {
                this.markHealth(state, 'starting', 'Aguardando leitura do QR Code');
              }
              this.broadcastSessions();
            },
            statusFind: (statusSession) => {
              state.status = statusSession;
              if (['isLogged', 'inChat', 'qrReadSuccess'].includes(statusSession)) state.qr = null;
              if (statusSession === 'browserClose' && !state.manualClose && !state.reconnecting) {
                this.markHealth(state, 'offline', 'Navegador da sessão foi fechado');
                setTimeout(() => this.reconnect(name).catch(() => {}), 3000);
              }
              if (['disconnectedMobile', 'qrReadFail', 'deleteToken'].includes(statusSession)) {
                this.markHealth(state, 'offline', 'Celular desvinculado do WhatsApp Web (é preciso ler o QR Code)');
              }
              this.broadcastSessions();
            },
            onLoadingScreen: (percent, message) => {
              state.loading = { percent, message };
              this.broadcastSessions();
            },
          });
          break;
        } catch (err) {
          if (state.manualClose || this.sessions.get(name) !== state) {
            await this.cleanupSessionBrowserLock(userDataDir).catch(() => {});
            return;
          }
          if (isRecoverableBrowserLaunchError(err) && healAttempt < 2) {
            console.warn(
              `[self-heal] Sessão "${name}" falhou ao abrir navegador (${err?.message || err}). Limpando processos/locks órfãos e tentando novamente (${healAttempt + 1}/2)...`
            );
            state.healthMessage = 'Destravando navegador anterior e reconectando...';
            this.broadcastSessions();
            await this.cleanupSessionBrowserLock(userDataDir).catch(() => {});
            await sleep(1500 * (healAttempt + 1));
            continue;
          }
          throw err;
        }
      }

      if (!client) return;

      // If session was closed or deleted while Chrome was still starting up, close immediately and never resurrect it!
      if (state.manualClose || this.sessions.get(name) !== state) {
        await client.close().catch(() => {});
        await this.cleanupSessionBrowserLock(userDataDir).catch(() => {});
        return;
      }

      state.client = client;
      state.status = 'connected';
      state.qr = null;
      state.loading = null;
      state.reconnectAttempts = 0;
      state.failCount = 0;
      state.deadCount = 0;
      this.markHealth(state, 'ok');
      db.upsertSessionConfig(name, { auto_start: true }); // reconnect this phone automatically on next boot

      try {
        const device = await client.getHostDevice();
        state.hostDevice = {
          id: device?.id?._serialized || device?.wid?._serialized || '',
          pushname: device?.pushname || '',
          platform: device?.platform || '',
        };
      } catch {}
      this.broadcastSessions();

      const onMsg = (msg) => {
        this.ingestMessage(state, msg, { isRealtime: true }).catch(() => {});
      };
      client.onAnyMessage(onMsg);
      client.onMessage(onMsg);

      client.onAck((ack) => {
        const waId = typeof ack?.id === 'string' ? ack.id : ack?.id?._serialized;
        if (!waId || typeof ack?.ack !== 'number') return;
        const updated = db.updateMessageAck(waId, ack.ack);
        if (updated) this.emit('ack', { wa_id: waId, ticket_id: updated.ticket_id, ack: updated.ack });
      });

      // Capture deletions made directly on the physical phone or by the contact ("Apagar para todos")
      if (typeof client.onRevokedMessage === 'function') {
        client.onRevokedMessage((ev) => this.handleRemoteRevoke(name, ev));
      }

      // Contact is typing / recording audio / online (handles @lid <-> @c.us and group participants)
      client.onPresenceChanged((ev) => this.handlePresenceEvent(name, ev));

      // Voice / video call events (make, receive, answer, reject, mute, hang up)
      this.registerCallListeners(name, client);

      // Connection health
      client.onStateChange((st) => {
        state.socketState = st;
        if (st === 'CONNECTED') {
          this.markHealth(state, 'ok');
        } else if (st === 'CONFLICT' || st === 'UNLAUNCHED') {
          if (typeof client.useHere === 'function') client.useHere().catch(() => {});
          this.markHealth(state, 'offline', 'WhatsApp Web aberto em outro lugar (tentando retomar a sessão)');
        } else if (st === 'UNPAIRED' || st === 'UNPAIRED_IDLE') {
          this.markHealth(state, 'offline', 'Celular desvinculado do WhatsApp Web (é preciso ler o QR Code)');
        } else if (['TIMEOUT', 'PROXYBLOCK', 'TOS_BLOCK', 'SMB_TOS_BLOCK', 'DEPRECATED_VERSION'].includes(st)) {
          this.markHealth(state, 'offline', `WhatsApp informou problema na conta (${st})`);
        }
      });
      client.onStreamChange((st) => {
        if (st === 'DISCONNECTED') {
          this.markHealth(state, 'reconnecting', 'Sem conexão com o WhatsApp (o celular está sem internet?)');
        } else if (st === 'CONNECTED') {
          this.markHealth(state, 'ok');
        }
      });

      await this.syncInitialChats(name, client);
    } catch (err) {
      await this.cleanupSessionBrowserLock(userDataDir).catch(() => {});
      state.status = 'error';
      state.error = err?.message || String(err);
      state.qr = null;
      this.markHealth(state, 'offline', `Falha ao iniciar: ${state.error}`);
      this.broadcastSessions();
      if (auto && !state.manualClose && this.sessions.get(name) === state && attempts < MAX_RECONNECT_ATTEMPTS) {
        this.clearRetryTimer(state);
        state.retryTimer = setTimeout(() => {
          state.retryTimer = null;
          if (state.manualClose || this.sessions.get(name) !== state) return;
          this.startSession(name, {}, { auto: true, attempts: attempts + 1 }).catch(() => {});
        }, Math.min(120000, 10000 * (attempts + 1)));
      }
    }
  }

  // ---------- voice calls (full-duplex audio bridge) ----------
  buildCallPayload(sessionName, rawCall, status, existing = null) {
    const peerJid = String(
      rawCall?.peerJid ||
      rawCall?.from ||
      existing?.peerJid ||
      ''
    );
    const groupJid = rawCall?.groupJid ? String(rawCall.groupJid) : (existing?.groupJid || null);
    const matched = peerJid ? db.findTicketForPresence(sessionName, peerJid) : null;
    const cfg = db.getSessionConfig(sessionName);
    const fallbackPhone = peerJid ? peerJid.split('@')[0] : '';
    const isOutgoing = Boolean(rawCall?.isOutgoing ?? rawCall?.outgoing ?? existing?.isOutgoing);
    const now = Date.now();
    return {
      sessionName,
      sessionLabel: cfg?.label || sessionName,
      callId: String(rawCall?.id || existing?.callId || ''),
      peerJid,
      groupJid,
      isGroup: Boolean(rawCall?.isGroup ?? existing?.isGroup ?? peerJid.endsWith('@g.us')),
      isVideo: Boolean(rawCall?.isVideo ?? existing?.isVideo),
      isOutgoing,
      status,
      muted: status === 'ended' ? false : Boolean(existing?.muted),
      ticketId: matched?.id || existing?.ticketId || null,
      contactName: matched?.contact_name || existing?.contactName || fallbackPhone || 'Contato WhatsApp',
      contactPhone: matched?.contact_phone || existing?.contactPhone || fallbackPhone,
      avatarUrl: matched?.avatar_url || existing?.avatarUrl || null,
      startedAt: existing?.startedAt || now,
      connectedAt: status === 'active' ? (existing?.connectedAt || now) : (existing?.connectedAt || null),
      endedAt: status === 'ended' ? now : null,
      wasConnected: Boolean(rawCall?.wasConnected ?? existing?.wasConnected ?? (existing?.connectedAt != null)),
    };
  }

  registerCallListeners(sessionName, client) {
    if (typeof client.onIncomingCall === 'function') {
      client.onIncomingCall((ev) => {
        if (ev?.outgoing) return;
        const existing = this.activeCalls.get(sessionName);
        const payload = this.buildCallPayload(sessionName, ev, 'ringing_in', existing);
        this.activeCalls.set(sessionName, payload);
        this.emit('call-event', payload);
      });
    }
    if (typeof client.onCallOutgoing === 'function') {
      client.onCallOutgoing((ev) => {
        const existing = this.activeCalls.get(sessionName);
        const payload = this.buildCallPayload(sessionName, { ...ev, isOutgoing: true }, 'calling', existing);
        this.activeCalls.set(sessionName, payload);
        this.emit('call-event', payload);
      });
    }
    if (typeof client.onCallRinging === 'function') {
      client.onCallRinging((ev) => {
        const existing = this.activeCalls.get(sessionName);
        const outgoing = Boolean(ev?.isOutgoing ?? ev?.outgoing ?? existing?.isOutgoing);
        const payload = this.buildCallPayload(sessionName, ev, outgoing ? 'ringing_out' : 'ringing_in', existing);
        this.activeCalls.set(sessionName, payload);
        this.emit('call-event', payload);
      });
    }
    if (typeof client.onCallAccepted === 'function') {
      client.onCallAccepted((ev) => {
        const existing = this.activeCalls.get(sessionName);
        const payload = this.buildCallPayload(sessionName, ev, 'active', existing);
        this.activeCalls.set(sessionName, payload);
        this.emit('call-event', payload);
      });
    }
    if (typeof client.onCallStateChanged === 'function') {
      client.onCallStateChanged((ev) => {
        const existing = this.activeCalls.get(sessionName);
        const stName = String(ev?.stateName || '').toUpperCase();
        if (!stName) return;
        if (stName.includes('END') || stName.includes('REJECT') || stName.includes('TIMEOUT') || stName.includes('FAIL') || stName.includes('MISS')) {
          const payload = this.buildCallPayload(sessionName, ev, 'ended', existing);
          this.activeCalls.delete(sessionName);
          this.emit('call-event', payload);
          return;
        }
        let nextStatus = null;
        if (stName.includes('ACTIVE') || stName.includes('ACCEPT') || stName.includes('CONNECT')) nextStatus = 'active';
        else if (stName.includes('RING')) nextStatus = Boolean(ev?.isOutgoing ?? existing?.isOutgoing) ? 'ringing_out' : 'ringing_in';
        else if (stName.includes('CALLING') || stName.includes('OFFER')) nextStatus = 'calling';
        if (nextStatus) {
          const payload = this.buildCallPayload(sessionName, ev, nextStatus, existing);
          this.activeCalls.set(sessionName, payload);
          this.emit('call-event', payload);
        }
      });
    }
    if (typeof client.onCallEnded === 'function') {
      client.onCallEnded((ev) => {
        const existing = this.activeCalls.get(sessionName);
        const payload = this.buildCallPayload(sessionName, ev, 'ended', existing);
        this.activeCalls.delete(sessionName);
        this.callRemoteFrameLogged.delete(sessionName);
        this.emit('call-event', payload);
      });
    }
    // Pre-arm remote audio capture BEFORE any call starts so WA-JS's AudioWorkletNode Proxy
    // intercepts WhatsApp Web's playback worklet when the call begins.
    if (typeof client.onCallAudioFrame === 'function') {
      client.onCallAudioFrame(
        (frame) => {
          if (!frame?.samples) return;
          const sinks = this.callAudioSinks.get(sessionName);
          if (!sinks || sinks.size === 0) return;
          try {
            const pcm = Buffer.from(frame.samples, 'base64');
            if (!pcm.length) return;
            const sr = frame.sampleRate || 16000;
            if (!this.callRemoteFrameLogged.has(sessionName)) {
              this.callRemoteFrameLogged.add(sessionName);
              console.log(`[call-audio] ${sessionName}: recebendo áudio remoto (${pcm.length} bytes @ ${sr}Hz)`);
            }
            for (const fn of sinks) {
              try { fn(pcm, sr); } catch {}
            }
          } catch {}
        },
        { source: 'remote' }
      );
    }
  }

  listActiveCalls() {
    return Array.from(this.activeCalls.values());
  }

  async startVoiceCall(sessionName, to) {
    const client = this.getClient(sessionName);
    if (typeof client.call !== 'function') {
      throw new Error('Esta sessão não suporta chamadas de voz.');
    }
    const chatId = normalizeRecipient(to);
    if (!chatId) throw new Error('Destinatário inválido para ligação.');
    if (chatId.endsWith('@g.us')) {
      throw new Error('Ligações diretas estão disponíveis apenas para conversas individuais.');
    }
    if (this.activeCalls.has(sessionName)) {
      throw new Error('Já existe uma ligação ativa nesta conta.');
    }
    this.callRemoteFrameLogged.delete(sessionName);
    if (typeof client.setCallAudioCapture === 'function') {
      await client.setCallAudioCapture(true).catch(() => {});
    }
    const info = await client.call(chatId, { isVideo: false, audioInjection: true });
    const payload = this.buildCallPayload(
      sessionName,
      { ...(info || {}), peerJid: info?.peerJid || chatId, isOutgoing: true, isVideo: false },
      'calling'
    );
    this.activeCalls.set(sessionName, payload);
    this.emit('call-event', payload);
    return payload;
  }

  async acceptVoiceCall(sessionName, callId) {
    const client = this.getClient(sessionName);
    if (typeof client.acceptCall !== 'function') {
      throw new Error('Esta sessão não suporta atender chamadas.');
    }
    const existing = this.activeCalls.get(sessionName);
    const targetId = callId || existing?.callId || undefined;
    this.callRemoteFrameLogged.delete(sessionName);
    if (typeof client.setCallAudioCapture === 'function') {
      await client.setCallAudioCapture(true).catch(() => {});
    }
    await client.acceptCall(targetId, { video: false, audioInjection: true });
    const payload = this.buildCallPayload(sessionName, { id: targetId }, 'active', existing);
    this.activeCalls.set(sessionName, payload);
    this.emit('call-event', payload);
    return payload;
  }

  async rejectVoiceCall(sessionName, callId) {
    const client = this.getClient(sessionName);
    const existing = this.activeCalls.get(sessionName);
    const targetId = callId || existing?.callId || undefined;
    if (typeof client.rejectCall === 'function') {
      await client.rejectCall(targetId).catch(() => {});
    }
    const payload = this.buildCallPayload(sessionName, { id: targetId }, 'ended', existing);
    this.activeCalls.delete(sessionName);
    this.callRemoteFrameLogged.delete(sessionName);
    this.emit('call-event', payload);
    return payload;
  }

  async endVoiceCall(sessionName, callId) {
    const existing = this.activeCalls.get(sessionName);
    const targetId = callId || existing?.callId || undefined;
    const s = this.sessions.get(sessionName);
    if (s?.client) {
      if (typeof s.client.endCall === 'function') await s.client.endCall(targetId).catch(() => {});
      if (typeof s.client.stopCallAudio === 'function') await s.client.stopCallAudio().catch(() => {});
    }
    const payload = this.buildCallPayload(sessionName, { id: targetId }, 'ended', existing);
    this.activeCalls.delete(sessionName);
    this.callRemoteFrameLogged.delete(sessionName);
    this.emit('call-event', payload);
    return payload;
  }

  async setVoiceCallMute(sessionName, muted, callId) {
    const client = this.getClient(sessionName);
    const existing = this.activeCalls.get(sessionName);
    if (!existing) throw new Error('Nenhuma ligação ativa nesta conta.');
    const targetId = callId || existing.callId || undefined;
    const nextMuted = Boolean(muted);
    if (typeof client.setCallMute === 'function') {
      await client.setCallMute(nextMuted, targetId).catch(() => {});
    }
    const payload = { ...existing, muted: nextMuted };
    this.activeCalls.set(sessionName, payload);
    this.emit('call-event', payload);
    return payload;
  }

  attachCallAudioStream(sessionName, onRemotePcm) {
    if (typeof onRemotePcm !== 'function') return { dispose: () => {} };
    let sinks = this.callAudioSinks.get(sessionName);
    if (!sinks) {
      sinks = new Set();
      this.callAudioSinks.set(sessionName, sinks);
    }
    sinks.add(onRemotePcm);
    return {
      dispose: () => {
        const cur = this.callAudioSinks.get(sessionName);
        if (!cur) return;
        cur.delete(onRemotePcm);
        if (cur.size === 0) this.callAudioSinks.delete(sessionName);
      },
    };
  }

  async pushVoiceCallPcm(sessionName, pcmBuffer) {
    if (!pcmBuffer?.length || this.callPushing.has(sessionName)) return;
    const s = this.sessions.get(sessionName);
    if (!s?.client || typeof s.client.pushCallAudio !== 'function') return;
    const cur = this.activeCalls.get(sessionName);
    if (!cur || cur.muted || cur.status === 'ended') return;
    this.callPushing.add(sessionName);
    try {
      await s.client.pushCallAudio(pcmBuffer, { sampleRate: 16000 });
    } catch {
      // ignore transient push error if call ended mid-frame
    } finally {
      this.callPushing.delete(sessionName);
    }
  }

  async closeSession(name) {
    const s = this.sessions.get(name);
    if (!s) return;
    s.manualClose = true;
    this.activeCalls.delete(name);
    this.callAudioSinks.delete(name);
    this.callRemoteFrameLogged.delete(name);
    this.clearRetryTimer(s);
    db.upsertSessionConfig(name, { auto_start: false });
    await this.closeClientSafely(s, 5000);
    await this.cleanupSessionBrowserLock(path.join(TOKENS_DIR, name));
    s.status = 'closed';
    s.health = 'closed';
    s.qr = null;
    this.broadcastSessions();
  }

  async logoutSession(name) {
    const s = this.sessions.get(name);
    if (!s || !s.client) throw new Error('Sessão não conectada.');
    s.manualClose = true;
    this.activeCalls.delete(name);
    this.callAudioSinks.delete(name);
    this.callRemoteFrameLogged.delete(name);
    this.clearRetryTimer(s);
    db.upsertSessionConfig(name, { auto_start: false });
    await s.client.logout().catch(() => {});
    await this.closeClientSafely(s, 5000);
    await this.cleanupSessionBrowserLock(path.join(TOKENS_DIR, name));
    s.status = 'closed';
    s.health = 'closed';
    s.qr = null;
    this.broadcastSessions();
  }

  killLockedChromeForDir(tokenPath) {
    if (process.platform !== 'win32' || !this.isPathInsideTokensDir(tokenPath)) return Promise.resolve(0);
    const resolved = path.resolve(tokenPath);
    return new Promise((resolve) => {
      const escaped = resolved.replace(/'/g, "''");
      const ps = [
        `$t = '${escaped}'`,
        `$pat = [regex]::Escape($t) + '(?=$|["''\\\\\\s/])'`,
        `$procs = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" -ErrorAction SilentlyContinue)`,
        `$matched = @($procs | Where-Object { $_.CommandLine -and [regex]::IsMatch($_.CommandLine, $pat, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase) } | Select-Object -ExpandProperty ProcessId)`,
        `$parentSet = New-Object 'System.Collections.Generic.HashSet[int]'`,
        `foreach ($id in $matched) { [void]$parentSet.Add([int]$id) }`,
        `$children = @($procs | Where-Object { $parentSet.Contains([int]$_.ParentProcessId) } | Select-Object -ExpandProperty ProcessId)`,
        `$targets = @($matched + $children | Sort-Object -Unique)`,
        `foreach ($id in $targets) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }`,
        `for ($i = 0; $i -lt 16; $i++) {`,
        `  if ($targets.Count -eq 0) { break }`,
        `  $alive = @(Get-Process -Id $targets -ErrorAction SilentlyContinue)`,
        `  if ($alive.Count -eq 0) { break }`,
        `  Start-Sleep -Milliseconds 150`,
        `}`,
        `Write-Output $targets.Count`,
      ].join('; ');
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
        { timeout: 9000, windowsHide: true },
        (_err, stdout) => {
          const count = Number(String(stdout || '').trim());
          resolve(Number.isFinite(count) ? count : 0);
        }
      );
    });
  }

  async safeRemoveTokenDir(tokenPath, name) {
    if (!fs.existsSync(tokenPath)) return;
    try {
      fs.rmSync(tokenPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
      return;
    } catch {}

    // Windows Chrome sub-processes can hold a brief handle on Lockfile/Crashpad: move out of the way and clean asynchronously
    const trashPath = path.join(TOKENS_DIR, `.trash_${name}_${Date.now()}`);
    let targetForRetry = tokenPath;
    try {
      fs.renameSync(tokenPath, trashPath);
      targetForRetry = trashPath;
    } catch {}

    const scheduleClean = (delayMs) => {
      setTimeout(() => {
        try {
          if (fs.existsSync(targetForRetry)) {
            fs.rmSync(targetForRetry, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 });
          }
        } catch {}
      }, delayMs);
    };
    scheduleClean(3000);
    scheduleClean(12000);
  }

  async deleteSession(rawName, { deleteHistory = true } = {}) {
    const name = sanitizeName(rawName);
    if (!name) throw new Error('Nome de sessão inválido.');
    this.deletedSessions.add(name);

    const tokenPath = path.join(TOKENS_DIR, name);
    this.activeCalls.delete(name);
    this.callAudioSinks.delete(name);
    this.callRemoteFrameLogged.delete(name);
    const s = this.sessions.get(name);
    if (s) {
      s.manualClose = true;
      this.clearRetryTimer(s);
      await this.closeClientSafely(s, 4000);
      this.sessions.delete(name);
    }

    // Surgical cleanup of any lingering Chrome process holding this specific session's userDataDir on Windows
    await this.killLockedChromeForDir(tokenPath);
    await sleep(450);

    // Always remove DB config & data unconditionally before touching Windows filesystem locks
    db.deleteSessionData(name, { deleteHistory });

    // Remove cached avatars belonging to this session
    try {
      const prefix = `${name}_`;
      for (const file of fs.readdirSync(AVATARS_DIR)) {
        if (file.startsWith(prefix)) {
          fs.rmSync(path.join(AVATARS_DIR, file), { force: true });
        }
      }
    } catch {}

    await this.safeRemoveTokenDir(tokenPath, name);

    this.broadcastSessions();
    this.emit('tickets-refresh', { sessionName: name });
  }

  async closeAll() {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.activeCalls.clear();
    this.callAudioSinks.clear();
    this.callRemoteFrameLogged.clear();
    const closing = Array.from(this.sessions.values()).map(async (s) => {
      s.manualClose = true; // do NOT touch auto_start: these phones come back on the next boot
      this.clearRetryTimer(s);
      await this.closeClientSafely(s, 4000);
      await this.cleanupSessionBrowserLock(path.join(TOKENS_DIR, s.name));
    });
    await Promise.allSettled(closing);
  }
}

module.exports = {
  WppManager,
  MEDIA_DIR,
  AVATARS_DIR,
  TOKENS_DIR,
  normalizeRecipient,
  __test: { matchesKeywords, applyVars, typingDuration, isWithinHours, extractBodyText, isRecoverableBrowserLaunchError },
};
