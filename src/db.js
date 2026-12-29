const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');

const DATA_DIR = process.env.WPP_DATA_DIR
  ? path.resolve(process.env.WPP_DATA_DIR)
  : path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'wpp-portaria.sqlite');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS condos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    address TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#3b82f6',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS session_configs (
    session_name TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    condo_id INTEGER REFERENCES condos(id) ON DELETE SET NULL,
    auto_reply_enabled INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'operator',
    condo_id INTEGER REFERENCES condos(id) ON DELETE SET NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL DEFAULT '#22c55e'
  );

  CREATE TABLE IF NOT EXISTS board_stages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#64748b',
    position INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS quick_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shortcut TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS auto_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    rule_type TEXT NOT NULL DEFAULT 'keyword',
    session_name TEXT NOT NULL DEFAULT '*',
    trigger_keywords TEXT NOT NULL DEFAULT '',
    reply_text TEXT NOT NULL,
    set_tag_id INTEGER REFERENCES tags(id) ON DELETE SET NULL,
    set_priority TEXT,
    start_hour TEXT,
    end_hour TEXT,
    cooldown_minutes INTEGER NOT NULL DEFAULT 30,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS webhooks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    events TEXT NOT NULL DEFAULT 'message,ticket_update',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_name TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    contact_name TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    unit_info TEXT NOT NULL DEFAULT '',
    is_group INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'waiting',
    priority TEXT NOT NULL DEFAULT 'normal',
    assigned_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    condo_id INTEGER REFERENCES condos(id) ON DELETE SET NULL,
    stage_id INTEGER REFERENCES board_stages(id) ON DELETE SET NULL,
    unread_count INTEGER NOT NULL DEFAULT 0,
    last_message_text TEXT NOT NULL DEFAULT '',
    last_message_at INTEGER NOT NULL DEFAULT 0,
    last_auto_reply_at INTEGER NOT NULL DEFAULT 0,
    first_inbound_at INTEGER,
    first_response_ms INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(session_name, chat_id)
  );

  CREATE TABLE IF NOT EXISTS ticket_tags (
    ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (ticket_id, tag_id)
  );

  CREATE TABLE IF NOT EXISTS chat_balloons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    icon TEXT NOT NULL DEFAULT '📦',
    color TEXT NOT NULL DEFAULT '#f59e0b',
    keywords TEXT NOT NULL DEFAULT '',
    auto_route INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS ticket_balloons (
    ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    balloon_id INTEGER NOT NULL REFERENCES chat_balloons(id) ON DELETE CASCADE,
    added_by TEXT NOT NULL DEFAULT 'manual',
    added_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (ticket_id, balloon_id)
  );

  CREATE TABLE IF NOT EXISTS balloon_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    balloon_id INTEGER NOT NULL REFERENCES chat_balloons(id) ON DELETE CASCADE,
    ticket_id INTEGER REFERENCES tickets(id) ON DELETE SET NULL,
    wa_id TEXT NOT NULL DEFAULT '',
    session_name TEXT NOT NULL DEFAULT '',
    session_label TEXT NOT NULL DEFAULT '',
    contact_name TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    sender_name TEXT NOT NULL DEFAULT '',
    from_me INTEGER NOT NULL DEFAULT 0,
    message_type TEXT NOT NULL DEFAULT 'chat',
    body TEXT NOT NULL DEFAULT '',
    media_url TEXT,
    media_mime TEXT,
    media_filename TEXT,
    note TEXT NOT NULL DEFAULT '',
    msg_timestamp INTEGER NOT NULL DEFAULT 0,
    added_by TEXT NOT NULL DEFAULT 'manual',
    created_by_user_id INTEGER,
    created_by_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    resolved_by_name TEXT NOT NULL DEFAULT '',
    resolved_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_balloon_items_unique_wa ON balloon_items(balloon_id, wa_id) WHERE wa_id != '';

  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    wa_id TEXT NOT NULL UNIQUE,
    ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    session_name TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    from_me INTEGER NOT NULL DEFAULT 0,
    sender_name TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT 'chat',
    body TEXT NOT NULL DEFAULT '',
    media_url TEXT,
    media_mime TEXT,
    media_filename TEXT,
    quoted_wa_id TEXT,
    quoted_body TEXT,
    ack INTEGER NOT NULL DEFAULT 0,
    timestamp INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    actor_user_id INTEGER,
    actor_name TEXT NOT NULL DEFAULT '',
    actor_email TEXT NOT NULL DEFAULT '',
    actor_role TEXT NOT NULL DEFAULT '',
    session_name TEXT NOT NULL DEFAULT '',
    session_label TEXT NOT NULL DEFAULT '',
    ticket_id INTEGER,
    chat_id TEXT NOT NULL DEFAULT '',
    contact_name TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    wa_id TEXT NOT NULL DEFAULT '',
    message_type TEXT NOT NULL DEFAULT '',
    original_body TEXT NOT NULL DEFAULT '',
    original_media_url TEXT,
    original_media_mime TEXT,
    original_media_filename TEXT,
    original_from_me INTEGER NOT NULL DEFAULT 0,
    original_sender_name TEXT NOT NULL DEFAULT '',
    original_timestamp INTEGER NOT NULL DEFAULT 0,
    delete_scope TEXT NOT NULL DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_name TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    is_my_contact INTEGER NOT NULL DEFAULT 0,
    is_business INTEGER NOT NULL DEFAULT 0,
    avatar_url TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(session_name, chat_id)
  );

  CREATE TABLE IF NOT EXISTS pinned_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER,
    wa_id TEXT NOT NULL DEFAULT '',
    session_name TEXT NOT NULL DEFAULT '',
    session_label TEXT NOT NULL DEFAULT '',
    contact_name TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    message_type TEXT NOT NULL DEFAULT 'chat',
    message_preview TEXT NOT NULL DEFAULT '',
    media_url TEXT,
    media_mime TEXT,
    media_filename TEXT,
    note TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'open',
    created_by_user_id INTEGER,
    created_by_name TEXT NOT NULL DEFAULT '',
    created_by_role TEXT NOT NULL DEFAULT 'operator',
    created_at INTEGER NOT NULL,
    resolved_by_user_id INTEGER,
    resolved_by_name TEXT NOT NULL DEFAULT '',
    resolved_at INTEGER NOT NULL DEFAULT 0,
    linked_tickets_json TEXT NOT NULL DEFAULT '[]'
  );

  CREATE INDEX IF NOT EXISTS idx_messages_ticket_ts ON messages(ticket_id, timestamp);
  CREATE INDEX IF NOT EXISTS idx_messages_ts ON messages(timestamp DESC);
  CREATE INDEX IF NOT EXISTS idx_tickets_last_msg ON tickets(last_message_at DESC);
  CREATE INDEX IF NOT EXISTS idx_tickets_session ON tickets(session_name, last_message_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ticket_tags_ticket ON ticket_tags(ticket_id);
  CREATE INDEX IF NOT EXISTS idx_notes_ticket ON notes(ticket_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_contacts_session_name ON contacts(session_name, name);
  CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(session_name, phone);
  CREATE INDEX IF NOT EXISTS idx_pinned_status_created ON pinned_notes(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_pinned_wa_id ON pinned_notes(wa_id);

  CREATE TABLE IF NOT EXISTS ai_cache (
    cache_key TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT '',
    result_json TEXT NOT NULL DEFAULT '{}',
    provider TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS condo_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    keywords TEXT NOT NULL DEFAULT '',
    rules_text TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ticket_radar (
    ticket_id INTEGER PRIMARY KEY,
    needs_reply INTEGER NOT NULL DEFAULT 0,
    urgency TEXT NOT NULL DEFAULT 'normal',
    category TEXT NOT NULL DEFAULT '',
    cat_icon TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    extracted_json TEXT NOT NULL DEFAULT '[]',
    draft_normal TEXT NOT NULL DEFAULT '',
    draft_calm TEXT NOT NULL DEFAULT '',
    condo_rule_matched TEXT NOT NULL DEFAULT '',
    pin_suggestion TEXT NOT NULL DEFAULT '',
    waiting_since INTEGER NOT NULL DEFAULT 0,
    last_msg_wa_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'ready',
    provider TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_ticket_radar_waiting ON ticket_radar(needs_reply, urgency, waiting_since);
`);

// --- Lightweight migrations (safe to run on every boot) ---
function addColumnIfMissing(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}
addColumnIfMissing('users', 'permissions_json', "TEXT NOT NULL DEFAULT '{}'");
addColumnIfMissing('users', 'token_version', 'INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('session_configs', 'ignore_groups', 'INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('session_configs', 'auto_start', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('session_configs', 'max_auto_per_hour', 'INTEGER NOT NULL DEFAULT 40');
addColumnIfMissing('session_configs', 'human_pause_minutes', 'INTEGER NOT NULL DEFAULT 60');
addColumnIfMissing('tickets', 'last_human_reply_at', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('tickets', 'avatar_url', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('messages', 'reaction', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('messages', 'deleted', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('messages', 'sent_by_user_id', 'INTEGER');
addColumnIfMissing('messages', 'sent_by_user_name', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('messages', 'deleted_by_user_id', 'INTEGER');
addColumnIfMissing('messages', 'deleted_by_user_name', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('messages', 'deleted_at', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('messages', 'deleted_scope', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('pinned_notes', 'linked_tickets_json', "TEXT NOT NULL DEFAULT '[]'");

// Remove Channels (@newsletter), Status/Broadcasts (@broadcast) and Meta AI bots (@bot)
db.exec("DELETE FROM tickets WHERE chat_id LIKE '%@newsletter' OR chat_id LIKE '%@broadcast' OR chat_id LIKE '%@bot'");
db.exec("UPDATE tickets SET contact_phone = '' WHERE is_group = 1");

function seedDefaults() {
  if (db.prepare('SELECT COUNT(*) AS c FROM condos').get().c === 0) {
    const ins = db.prepare('INSERT INTO condos (name, address, color) VALUES (?, ?, ?)');
    ins.run('Portaria Central', 'Central 24h', '#3b82f6');
    ins.run('Residencial Solar', 'Torre A e B', '#22c55e');
    ins.run('Edifício Horizonte', 'Rua Principal, 100', '#a855f7');
  }

  // NOTE: default admin/user creation is handled by server bootstrap (env-driven) to avoid hardcoded credentials.


  if (db.prepare('SELECT COUNT(*) AS c FROM tags').get().c === 0) {
    const ins = db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)');
    ins.run('Visitante', '#3b82f6');
    ins.run('Entrega / Encomenda', '#f59e0b');
    ins.run('Prestador de Serviço', '#a855f7');
    ins.run('Emergência', '#ef4444');
    ins.run('Portão / Interfone', '#06b6d4');
  }

  if (db.prepare('SELECT COUNT(*) AS c FROM board_stages').get().c === 0) {
    const ins = db.prepare('INSERT INTO board_stages (name, color, position) VALUES (?, ?, ?)');
    ins.run('Nova Solicitação', '#64748b', 1);
    ins.run('Em Verificação', '#3b82f6', 2);
    ins.run('Aguardando Morador', '#f59e0b', 3);
    ins.run('Liberado / Concluído', '#22c55e', 4);
    ins.run('Ocorrência Registrada', '#ef4444', 5);
  }

  if (db.prepare('SELECT COUNT(*) AS c FROM quick_replies').get().c === 0) {
    const ins = db.prepare('INSERT INTO quick_replies (shortcut, title, content) VALUES (?, ?, ?)');
    ins.run('/dados', 'Solicitar Dados de Liberação', 'Para agilizar a liberação, informe por favor: Nome completo, Documento (RG/CPF) e Bloco/Apartamento.');
    ins.run('/visitante', 'Confirmando com Morador', 'Recebemos os dados do visitante. Estamos confirmando a autorização com o morador, aguarde um instante.');
    ins.run('/entrega', 'Entrega Recebida', 'Sua encomenda foi recebida e registrada na portaria. Já está disponível para retirada!');
    ins.run('/liberado', 'Acesso Liberado', 'Acesso liberado pela Portaria Remota! Por favor, aguarde o fechamento completo do portão.');
  }

  if (db.prepare('SELECT COUNT(*) AS c FROM auto_rules').get().c === 0) {
    const tagVisit = db.prepare('SELECT id FROM tags WHERE name = ?').get('Visitante')?.id || null;
    const tagEntrega = db.prepare('SELECT id FROM tags WHERE name = ?').get('Entrega / Encomenda')?.id || null;
    const tagPrest = db.prepare('SELECT id FROM tags WHERE name = ?').get('Prestador de Serviço')?.id || null;
    const tagEmerg = db.prepare('SELECT id FROM tags WHERE name = ?').get('Emergência')?.id || null;

    const ins = db.prepare(`
      INSERT INTO auto_rules (name, rule_type, session_name, trigger_keywords, reply_text, set_tag_id, set_priority, start_hour, end_hour, cooldown_minutes, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    ins.run(
      'Boas-vindas / Menu da Portaria',
      'welcome',
      '*',
      '',
      'Olá! Bem-vindo à *CentralZap 24h*.\nDigite o número da opção desejada:\n\n*1* - Liberação de Visitante\n*2* - Entrega / Encomenda\n*3* - Prestador de Serviço\n*4* - Emergência / Urgência\n\nUm operador já vai acompanhar seu atendimento.',
      null,
      null,
      null,
      null,
      60,
      1
    );

    ins.run(
      'Opção 1 — Visitante',
      'keyword',
      '*',
      '1,visitante,visita,liberar',
      'Entendido (*Visitante*). Por favor informe:\n• Nome completo do visitante\n• Bloco e Apartamento/Casa\n• Documento ou placa do veículo (se houver)',
      tagVisit,
      'normal',
      null,
      null,
      0,
      1
    );

    ins.run(
      'Opção 2 — Entrega / Encomenda',
      'keyword',
      '*',
      '2,entrega,encomenda,ifood,delivery,correio',
      'Entendido (*Entrega/Encomenda*). Informe o *Bloco e Apartamento* e o nome do destinatário para registrarmos e avisarmos o morador.',
      tagEntrega,
      'normal',
      null,
      null,
      0,
      1
    );

    ins.run(
      'Opção 3 — Prestador de Serviço',
      'keyword',
      '*',
      '3,prestador,servico,serviço,tecnico,técnico,manutencao',
      'Entendido (*Prestador de Serviço*). Envie por favor:\n• Nome completo e RG/CPF\n• Empresa\n• Bloco/Apartamento e serviço a realizar',
      tagPrest,
      'normal',
      null,
      null,
      0,
      1
    );

    ins.run(
      'Opção 4 — Emergência',
      'keyword',
      '*',
      '4,emergencia,emergência,urgente,socorro,alarme,portao travado',
      '🚨 *ALERTA DE EMERGÊNCIA REGISTRADO!*\nSeu chamado foi marcado como prioridade máxima na central e um operador está sendo acionado imediatamente.',
      tagEmerg,
      'emergency',
      null,
      null,
      0,
      1
    );

    ins.run(
      'Aviso de Plantão Noturno (Opcional)',
      'off_hours',
      '*',
      '',
      'Estamos em *Plantão Noturno* (22h às 06h). Em caso de urgência, digite *4* para acionar o alerta imediato da central.',
      null,
      null,
      '22:00',
      '06:00',
      60,
      0
    );
  }
}

seedDefaults();

// --- Users & Granular Permissions ---
const PERMISSION_KEYS = [
  'can_delete_messages',
  'can_forward_messages',
  'can_start_chat',
  'can_view_dashboard',
  'can_manage_sessions',
  'can_manage_replies',
  'can_view_audit',
  'can_resolve_pins',
];

const DEFAULT_OPERATOR_PERMISSIONS = {
  can_delete_messages: true,
  can_forward_messages: true,
  can_start_chat: true,
  can_view_dashboard: true,
  can_manage_sessions: false,
  can_manage_replies: false,
  can_view_audit: false,
  can_resolve_pins: true,
};

const ALL_ADMIN_PERMISSIONS = Object.fromEntries(PERMISSION_KEYS.map((k) => [k, true]));

function normalizePermissionsInput(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      obj = {};
    }
  }
  if (!obj || typeof obj !== 'object') obj = {};
  const out = {};
  for (const key of PERMISSION_KEYS) {
    out[key] = obj[key] !== undefined ? Boolean(obj[key]) : DEFAULT_OPERATOR_PERMISSIONS[key];
  }
  return out;
}

function resolvePermissions(role, rawJson) {
  if (role === 'admin') return { ...ALL_ADMIN_PERMISSIONS };
  return normalizePermissionsInput(rawJson);
}

function hasPermission(user, perm) {
  if (!user || !user.active) return false;
  if (user.role === 'admin') return true;
  if (!perm) return false;
  const perms = user.permissions || resolvePermissions(user.role, user.permissions_json);
  return Boolean(perms[perm]);
}

function normalizeLogin(raw) {
  return String(raw || '').trim().toLowerCase();
}

function isValidLogin(raw) {
  const clean = normalizeLogin(raw);
  return /^[a-z0-9._@-]{3,60}$/.test(clean) && !clean.startsWith('.') && !clean.endsWith('.');
}

function formatUserRow(row, { includePasswordHash = false } = {}) {
  if (!row) return null;
  const out = {
    id: row.id,
    name: row.name,
    username: row.email,
    email: row.email,
    role: row.role,
    condo_id: row.condo_id ?? null,
    condo_name: row.condo_name ?? null,
    active: Boolean(row.active),
    token_version: Number(row.token_version || 1),
    permissions: resolvePermissions(row.role, row.permissions_json),
    created_at: row.created_at,
  };
  if (includePasswordHash) out.password_hash = row.password_hash;
  return out;
}

function getUserByLogin(rawLogin) {
  const login = normalizeLogin(rawLogin);
  if (!login) return null;
  let row = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(login);
  // Seamless fallback between short usernames ("supervisor") and legacy "@portaria.local"
  if (!row && !login.includes('@')) {
    row = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(`${login}@portaria.local`);
  } else if (!row && login.endsWith('@portaria.local')) {
    const shortName = login.replace(/@portaria\.local$/, '');
    row = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(shortName);
  }
  return formatUserRow(row, { includePasswordHash: true });
}

function getUserByEmail(email) {
  return getUserByLogin(email);
}

function getUserById(id) {
  const row = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.condo_id, u.active, u.token_version, u.permissions_json, u.created_at, c.name AS condo_name
       FROM users u LEFT JOIN condos c ON c.id = u.condo_id WHERE u.id = ?`
    )
    .get(id);
  return formatUserRow(row);
}

function getUserByIdWithHash(id) {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return formatUserRow(row, { includePasswordHash: true });
}

function listUsers() {
  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.condo_id, u.active, u.token_version, u.permissions_json, u.created_at, c.name AS condo_name
       FROM users u LEFT JOIN condos c ON c.id = u.condo_id ORDER BY u.id ASC`
    )
    .all();
  return rows.map((r) => formatUserRow(r));
}

function countActiveAdmins() {
  const row = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1").get();
  return Number(row?.c || 0);
}

function createUser({ name, username, email, password, role = 'operator', condo_id = null, permissions = null }) {
  const login = normalizeLogin(username || email);
  const safeRole = role === 'admin' ? 'admin' : 'operator';
  const permJson = JSON.stringify(permissions ? normalizePermissionsInput(permissions) : DEFAULT_OPERATOR_PERMISSIONS);
  const res = db
    .prepare('INSERT INTO users (name, email, password_hash, role, condo_id, permissions_json) VALUES (?, ?, ?, ?, ?, ?)')
    .run(name, login, hashPassword(password), safeRole, condo_id || null, permJson);
  return getUserById(res.lastInsertRowid);
}

function updateUser(id, patch = {}) {
  const cur = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!cur) return null;

  const nextRole = patch.role !== undefined ? (patch.role === 'admin' ? 'admin' : 'operator') : cur.role;
  const nextActive = patch.active !== undefined ? (patch.active ? 1 : 0) : cur.active;

  if (cur.role === 'admin' && cur.active === 1 && (nextRole !== 'admin' || nextActive !== 1)) {
    if (countActiveAdmins() <= 1) {
      throw new Error('Não é possível rebaixar ou desativar o único Supervisor ativo do sistema.');
    }
  }

  const sets = [];
  const params = [];
  let shouldBumpTokenVersion = false;

  if (patch.name !== undefined) {
    const cleanName = String(patch.name || '').trim().slice(0, 80);
    if (!cleanName) throw new Error('O nome do usuário não pode ficar vazio.');
    sets.push('name = ?');
    params.push(cleanName);
  }
  const rawLoginPatch = patch.username !== undefined ? patch.username : patch.email;
  if (rawLoginPatch !== undefined) {
    const cleanLogin = normalizeLogin(rawLoginPatch);
    if (!isValidLogin(cleanLogin)) {
      throw new Error('Informe um usuário válido (3 a 60 caracteres: letras, números, ponto, traço ou _).');
    }
    const conflict = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?').get(cleanLogin, id);
    if (conflict) throw new Error('Este usuário já está em uso por outra conta.');
    sets.push('email = ?');
    params.push(cleanLogin);
  }
  if (patch.role !== undefined) {
    sets.push('role = ?');
    params.push(nextRole);
    if (nextRole !== cur.role) shouldBumpTokenVersion = true;
  }
  if (patch.active !== undefined) {
    sets.push('active = ?');
    params.push(nextActive);
    if (nextActive === 0 && cur.active === 1) shouldBumpTokenVersion = true;
  }
  if (patch.condo_id !== undefined) {
    let nextCondoId = null;
    if (patch.condo_id !== null && patch.condo_id !== '') {
      const parsed = Number(patch.condo_id);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error('Condomínio inválido.');
      }
      const condoExists = db.prepare('SELECT id FROM condos WHERE id = ?').get(parsed);
      if (!condoExists) throw new Error('Condomínio selecionado não encontrado.');
      nextCondoId = parsed;
    }
    if (nextRole === 'admin') nextCondoId = null;
    sets.push('condo_id = ?');
    params.push(nextCondoId);
    if ((cur.condo_id ?? null) !== nextCondoId) shouldBumpTokenVersion = true;
  } else if (nextRole === 'admin' && cur.condo_id !== null) {
    sets.push('condo_id = NULL');
  }
  if (patch.permissions !== undefined) {
    const merged = normalizePermissionsInput({
      ...normalizePermissionsInput(cur.permissions_json),
      ...patch.permissions,
    });
    sets.push('permissions_json = ?');
    params.push(JSON.stringify(merged));
  }
  if (patch.password !== undefined && String(patch.password).length > 0) {
    const pwd = String(patch.password);
    if (pwd.length < 8) throw new Error('A nova senha deve ter pelo menos 8 caracteres.');
    sets.push('password_hash = ?');
    params.push(hashPassword(pwd));
    shouldBumpTokenVersion = true;
  }
  if (shouldBumpTokenVersion) {
    sets.push('token_version = COALESCE(token_version, 1) + 1');
  }

  if (sets.length) {
    params.push(id);
    db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  }
  return getUserById(id);
}

function bumpUserTokenVersion(id) {
  db.prepare('UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?').run(id);
  return getUserById(id);
}

function updateUserPassword(id, newPassword) {
  db.prepare('UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?').run(
    hashPassword(newPassword),
    id
  );
  return getUserById(id);
}

function deleteUser(id) {
  const cur = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (cur && cur.role === 'admin' && cur.active === 1 && countActiveAdmins() <= 1) {
    throw new Error('Não é possível excluir o único Supervisor ativo do sistema.');
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
}

// --- Condos & Session Configs ---
function listCondos() {
  return db.prepare('SELECT * FROM condos ORDER BY id ASC').all();
}

function createCondo({ name, address = '', color = '#3b82f6' }) {
  const res = db.prepare('INSERT INTO condos (name, address, color) VALUES (?, ?, ?)').run(name, address, color);
  return db.prepare('SELECT * FROM condos WHERE id = ?').get(res.lastInsertRowid);
}

function getSessionConfig(sessionName) {
  return db
    .prepare(
      `SELECT sc.*, c.name AS condo_name, c.color AS condo_color
       FROM session_configs sc LEFT JOIN condos c ON c.id = sc.condo_id
       WHERE sc.session_name = ?`
    )
    .get(sessionName);
}

function listSessionConfigs() {
  return db
    .prepare(
      `SELECT sc.*, c.name AS condo_name, c.color AS condo_color
       FROM session_configs sc LEFT JOIN condos c ON c.id = sc.condo_id`
    )
    .all();
}

// Merges only the provided fields, so reconnecting a phone never wipes its saved settings.
function upsertSessionConfig(sessionName, patch = {}) {
  const cur = db.prepare('SELECT * FROM session_configs WHERE session_name = ?').get(sessionName);
  const flag = (key, fallback) => (patch[key] !== undefined ? (patch[key] ? 1 : 0) : cur ? cur[key] : fallback);
  const num = (key, fallback, min, max) => {
    const raw = patch[key] !== undefined ? Number(patch[key]) : cur ? Number(cur[key]) : fallback;
    const safe = Number.isFinite(raw) ? raw : fallback;
    return Math.min(max, Math.max(min, Math.round(safe)));
  };
  const next = {
    label: patch.label !== undefined ? patch.label || sessionName : cur?.label || sessionName,
    condo_id: patch.condo_id !== undefined ? patch.condo_id || null : cur?.condo_id ?? null,
    auto_reply_enabled: flag('auto_reply_enabled', 0),
    ignore_groups: flag('ignore_groups', 1),
    auto_start: flag('auto_start', 0),
    max_auto_per_hour: num('max_auto_per_hour', 40, 1, 500),
    human_pause_minutes: num('human_pause_minutes', 60, 0, 1440),
  };
  db.prepare(
    `INSERT INTO session_configs
       (session_name, label, condo_id, auto_reply_enabled, ignore_groups, auto_start, max_auto_per_hour, human_pause_minutes, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(session_name) DO UPDATE SET
       label = excluded.label,
       condo_id = excluded.condo_id,
       auto_reply_enabled = excluded.auto_reply_enabled,
       ignore_groups = excluded.ignore_groups,
       auto_start = excluded.auto_start,
       max_auto_per_hour = excluded.max_auto_per_hour,
       human_pause_minutes = excluded.human_pause_minutes,
       updated_at = datetime('now')`
  ).run(
    sessionName,
    next.label,
    next.condo_id,
    next.auto_reply_enabled,
    next.ignore_groups,
    next.auto_start,
    next.max_auto_per_hour,
    next.human_pause_minutes
  );
  return getSessionConfig(sessionName);
}

function deleteSessionData(sessionName, { deleteHistory = true } = {}) {
  db.prepare('DELETE FROM session_configs WHERE session_name = ?').run(sessionName);
  db.prepare('DELETE FROM auto_rules WHERE session_name = ?').run(sessionName);
  if (deleteHistory) {
    db.prepare('DELETE FROM tickets WHERE session_name = ?').run(sessionName);
    db.prepare('DELETE FROM contacts WHERE session_name = ?').run(sessionName);
  }
}

function runInTransaction(fn) {
  db.exec('BEGIN');
  try {
    const res = fn();
    db.exec('COMMIT');
    return res;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

// --- Synced WhatsApp Contacts ---
function upsertContactsBatch(sessionName, items = []) {
  if (!sessionName || !Array.isArray(items) || !items.length) return 0;
  const stmt = db.prepare(
    `INSERT INTO contacts (session_name, chat_id, name, phone, is_my_contact, is_business, avatar_url, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(session_name, chat_id) DO UPDATE SET
       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE contacts.name END,
       phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE contacts.phone END,
       is_my_contact = MAX(contacts.is_my_contact, excluded.is_my_contact),
       is_business = MAX(contacts.is_business, excluded.is_business),
       avatar_url = CASE WHEN excluded.avatar_url != '' THEN excluded.avatar_url ELSE contacts.avatar_url END,
       updated_at = datetime('now')`
  );
  let count = 0;
  runInTransaction(() => {
    for (const c of items) {
      if (!c?.chat_id) continue;
      stmt.run(
        sessionName,
        String(c.chat_id),
        String(c.name || '').trim().slice(0, 120),
        String(c.phone || '').replace(/\D/g, '').slice(0, 20),
        c.is_my_contact ? 1 : 0,
        c.is_business ? 1 : 0,
        String(c.avatar_url || '')
      );
      count++;
    }
  });
  return count;
}

function listContacts({ sessionName = 'all', search = '', limit = 1500, scopeCondoId = null } = {}) {
  const where = [
    "c.chat_id NOT LIKE '%@newsletter'",
    "c.chat_id NOT LIKE '%@broadcast'",
    "c.chat_id NOT LIKE '%@bot'",
    "c.chat_id NOT LIKE '%@g.us'",
  ];
  const params = [];
  if (scopeCondoId && Number(scopeCondoId) > 0) {
    where.push('sc.condo_id = ?');
    params.push(Number(scopeCondoId));
  }
  if (sessionName && sessionName !== 'all') {
    where.push('c.session_name = ?');
    params.push(sessionName);
  }
  if (search && String(search).trim()) {
    const q = `%${String(search).trim().toLowerCase()}%`;
    where.push('(LOWER(c.name) LIKE ? OR LOWER(c.phone) LIKE ? OR LOWER(c.chat_id) LIKE ?)');
    params.push(q, q, q);
  }
  const safeLimit = Math.min(3000, Math.max(50, Number(limit || 1500)));
  return db
    .prepare(
      `SELECT c.*, COALESCE(sc.label, c.session_name) AS session_label
       FROM contacts c
       LEFT JOIN session_configs sc ON sc.session_name = c.session_name
       WHERE ${where.join(' AND ')}
       ORDER BY c.is_my_contact DESC, LOWER(CASE WHEN c.name != '' THEN c.name ELSE c.phone END) ASC
       LIMIT ?`
    )
    .all(...params, safeLimit)
    .map((r) => ({
      ...r,
      is_my_contact: Boolean(r.is_my_contact),
      is_business: Boolean(r.is_business),
    }));
}

function ensureTicketForContact({ sessionName, chatId, name = '', phone = '' }) {
  if (!sessionName || !chatId) return null;
  // First check existing ticket by exact chat_id OR @lid/@c.us phone match to prevent duplicates!
  const existing =
    findTicketForPresence(sessionName, chatId) ||
    (phone ? findTicketForPresence(sessionName, `${String(phone).replace(/\D/g, '')}@c.us`) : null);
  if (existing) {
    const full = getTicketById(existing.id);
    const digits = String(phone || '').replace(/\D/g, '');
    const patch = {};
    if (name && (!full.contact_name || full.contact_name === full.contact_phone || full.contact_name.includes('@'))) {
      patch.contact_name = name;
    }
    if (digits && (!full.contact_phone || full.contact_phone === String(full.chat_id).split('@')[0])) {
      patch.contact_phone = digits;
    }
    return Object.keys(patch).length ? updateTicket(full.id, patch) : full;
  }

  const digits = String(phone || String(chatId).split('@')[0]).replace(/\D/g, '');
  const { ticket } = upsertTicketFromChat({
    sessionName,
    chatId,
    contactName: name || digits,
    isGroup: String(chatId).endsWith('@g.us'),
    lastMessageText: '',
    lastMessageAt: Date.now(),
    incrementUnread: false,
    isOutbound: true,
  });
  if (digits && ticket.contact_phone !== digits) {
    return updateTicket(ticket.id, { contact_phone: digits });
  }
  return ticket;
}

// --- Tags, Board Stages, Quick Replies, Auto Rules, Webhooks ---
function listTags() {
  return db.prepare('SELECT * FROM tags ORDER BY name ASC').all();
}

function createTag({ name, color = '#22c55e' }) {
  const res = db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run(name, color);
  return db.prepare('SELECT * FROM tags WHERE id = ?').get(res.lastInsertRowid);
}

function listBoardStages() {
  return db.prepare('SELECT * FROM board_stages ORDER BY position ASC, id ASC').all();
}

function listQuickReplies() {
  return db.prepare('SELECT * FROM quick_replies ORDER BY shortcut ASC').all();
}

function createQuickReply({ shortcut, title, content }) {
  const normalized = shortcut.startsWith('/') ? shortcut.toLowerCase() : '/' + shortcut.toLowerCase();
  const res = db
    .prepare('INSERT INTO quick_replies (shortcut, title, content) VALUES (?, ?, ?)')
    .run(normalized, title, content);
  return db.prepare('SELECT * FROM quick_replies WHERE id = ?').get(res.lastInsertRowid);
}

function deleteQuickReply(id) {
  db.prepare('DELETE FROM quick_replies WHERE id = ?').run(id);
}

function listAutoRules() {
  return db
    .prepare(
      `SELECT ar.*, t.name AS tag_name, t.color AS tag_color
       FROM auto_rules ar LEFT JOIN tags t ON t.id = ar.set_tag_id
       ORDER BY ar.id ASC`
    )
    .all()
    .map((r) => ({ ...r, active: Boolean(r.active) }));
}

function createAutoRule({
  name,
  rule_type = 'keyword',
  session_name = '*',
  trigger_keywords = '',
  reply_text,
  set_tag_id = null,
  set_priority = null,
  start_hour = null,
  end_hour = null,
  cooldown_minutes = 30,
  active = true,
}) {
  const res = db
    .prepare(
      `INSERT INTO auto_rules (name, rule_type, session_name, trigger_keywords, reply_text, set_tag_id, set_priority, start_hour, end_hour, cooldown_minutes, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      name,
      rule_type,
      session_name || '*',
      trigger_keywords || '',
      reply_text,
      set_tag_id || null,
      set_priority || null,
      start_hour || null,
      end_hour || null,
      Number(cooldown_minutes || 0),
      active ? 1 : 0
    );
  return listAutoRules().find((r) => r.id === Number(res.lastInsertRowid));
}

function updateAutoRule(id, patch) {
  const allowed = ['name', 'rule_type', 'session_name', 'trigger_keywords', 'reply_text', 'set_tag_id', 'set_priority', 'start_hour', 'end_hour', 'cooldown_minutes', 'active'];
  const sets = [];
  const params = [];
  for (const key of allowed) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`);
      if (key === 'active') params.push(patch[key] ? 1 : 0);
      else params.push(patch[key] === '' ? null : patch[key]);
    }
  }
  if (!sets.length) return listAutoRules().find((r) => r.id === id);
  params.push(id);
  db.prepare(`UPDATE auto_rules SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return listAutoRules().find((r) => r.id === id);
}

function deleteAutoRule(id) {
  db.prepare('DELETE FROM auto_rules WHERE id = ?').run(id);
}

function listWebhooks() {
  return db.prepare('SELECT * FROM webhooks ORDER BY id DESC').all();
}

function createWebhook({ name, url, events = 'message,ticket_update' }) {
  const res = db.prepare('INSERT INTO webhooks (name, url, events) VALUES (?, ?, ?)').run(name, url, events);
  return db.prepare('SELECT * FROM webhooks WHERE id = ?').get(res.lastInsertRowid);
}

function deleteWebhook(id) {
  db.prepare('DELETE FROM webhooks WHERE id = ?').run(id);
}

// --- Tickets (Chamados de Portaria) ---
function getTicketTags(ticketId) {
  return db
    .prepare(
      `SELECT t.id, t.name, t.color FROM tags t
       INNER JOIN ticket_tags tt ON tt.tag_id = t.id WHERE tt.ticket_id = ?`
    )
    .all(ticketId);
}

function enrichTicket(row) {
  if (!row) return null;
  return {
    ...row,
    is_group: Boolean(row.is_group),
    tags: getTicketTags(row.id),
    balloon_ids: getTicketBalloonIds(row.id),
  };
}

function enrichTicketsBatch(rows) {
  if (!rows || !rows.length) return [];
  const allTagLinks = db
    .prepare(
      `SELECT tt.ticket_id, t.id, t.name, t.color
       FROM ticket_tags tt INNER JOIN tags t ON t.id = tt.tag_id`
    )
    .all();
  const byTicket = new Map();
  for (const r of allTagLinks) {
    let arr = byTicket.get(r.ticket_id);
    if (!arr) {
      arr = [];
      byTicket.set(r.ticket_id, arr);
    }
    arr.push({ id: r.id, name: r.name, color: r.color });
  }
  const allBalloonLinks = db
    .prepare('SELECT ticket_id, balloon_id FROM ticket_balloons ORDER BY added_at ASC')
    .all();
  const balloonsByTicket = new Map();
  for (const r of allBalloonLinks) {
    let arr = balloonsByTicket.get(r.ticket_id);
    if (!arr) {
      arr = [];
      balloonsByTicket.set(r.ticket_id, arr);
    }
    arr.push(Number(r.balloon_id));
  }
  return rows.map((row) => ({
    ...row,
    is_group: Boolean(row.is_group),
    tags: byTicket.get(row.id) || [],
    balloon_ids: balloonsByTicket.get(row.id) || [],
  }));
}

// --- Chat Balloons (Routing Queues / Folders like "Correios") ---
function normalizeMatchText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function formatBalloonRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    icon: row.icon || '📦',
    color: row.color || '#f59e0b',
    keywords: row.keywords || '',
    auto_route: Boolean(row.auto_route),
    position: Number(row.position || 0),
    created_at: row.created_at,
  };
}

function listChatBalloons({ scopeCondoId = null } = {}) {
  const rows = db.prepare('SELECT * FROM chat_balloons ORDER BY position ASC, id ASC').all();
  const hasScope = Boolean(scopeCondoId && Number(scopeCondoId) > 0);
  const cid = hasScope ? Number(scopeCondoId) : null;
  const countStmt = hasScope
    ? db.prepare(`
        SELECT status, COUNT(*) AS c FROM balloon_items bi
        WHERE bi.balloon_id = ?
          AND (
            EXISTS (SELECT 1 FROM tickets tk WHERE tk.id = bi.ticket_id AND tk.condo_id = ?)
            OR EXISTS (SELECT 1 FROM session_configs sc WHERE sc.session_name = bi.session_name AND sc.condo_id = ?)
          )
        GROUP BY status
      `)
    : db.prepare('SELECT status, COUNT(*) AS c FROM balloon_items WHERE balloon_id = ? GROUP BY status');

  return rows.map((r) => {
    const base = formatBalloonRow(r);
    const counts = hasScope ? countStmt.all(r.id, cid, cid) : countStmt.all(r.id);
    let openCount = 0;
    let resolvedCount = 0;
    for (const c of counts) {
      if (c.status === 'resolved') resolvedCount = Number(c.c || 0);
      else if (c.status === 'open') openCount = Number(c.c || 0);
    }
    return { ...base, open_count: openCount, resolved_count: resolvedCount };
  });
}

function getChatBalloonById(id) {
  const row = db.prepare('SELECT * FROM chat_balloons WHERE id = ?').get(Number(id));
  return formatBalloonRow(row);
}

function createChatBalloon({ name, icon = '📦', color = '#f59e0b', keywords = '', auto_route = true } = {}) {
  const cleanName = String(name || '').trim().slice(0, 60);
  if (!cleanName) throw new Error('Informe o nome do balão (ex.: Correios).');
  const existing = db.prepare('SELECT id FROM chat_balloons WHERE LOWER(name) = LOWER(?)').get(cleanName);
  if (existing) throw new Error(`Já existe um balão chamado "${cleanName}".`);
  const cleanIcon = String(icon || '📦').trim().slice(0, 8) || '📦';
  const cleanColor = /^#[0-9a-fA-F]{6}$/.test(String(color || '').trim()) ? String(color).trim().toLowerCase() : '#f59e0b';
  const cleanKeywords = String(keywords || '').trim().slice(0, 500);
  const maxPos = db.prepare('SELECT COALESCE(MAX(position), 0) AS m FROM chat_balloons').get()?.m || 0;
  const res = db
    .prepare('INSERT INTO chat_balloons (name, icon, color, keywords, auto_route, position) VALUES (?, ?, ?, ?, ?, ?)')
    .run(cleanName, cleanIcon, cleanColor, cleanKeywords, auto_route ? 1 : 0, Number(maxPos) + 1);
  return getChatBalloonById(res.lastInsertRowid);
}

function updateChatBalloon(id, patch = {}) {
  const cur = getChatBalloonById(id);
  if (!cur) return null;
  const sets = [];
  const params = [];
  if (patch.name !== undefined) {
    const cleanName = String(patch.name || '').trim().slice(0, 60);
    if (!cleanName) throw new Error('O nome do balão não pode ficar vazio.');
    const conflict = db
      .prepare('SELECT id FROM chat_balloons WHERE LOWER(name) = LOWER(?) AND id != ?')
      .get(cleanName, Number(id));
    if (conflict) throw new Error(`Já existe outro balão chamado "${cleanName}".`);
    sets.push('name = ?');
    params.push(cleanName);
  }
  if (patch.icon !== undefined) {
    sets.push('icon = ?');
    params.push(String(patch.icon || '📦').trim().slice(0, 8) || '📦');
  }
  if (patch.color !== undefined) {
    const cleanColor = /^#[0-9a-fA-F]{6}$/.test(String(patch.color || '').trim()) ? String(patch.color).trim().toLowerCase() : cur.color;
    sets.push('color = ?');
    params.push(cleanColor);
  }
  if (patch.keywords !== undefined) {
    sets.push('keywords = ?');
    params.push(String(patch.keywords || '').trim().slice(0, 500));
  }
  if (patch.auto_route !== undefined) {
    sets.push('auto_route = ?');
    params.push(patch.auto_route ? 1 : 0);
  }
  if (sets.length) {
    params.push(Number(id));
    db.prepare(`UPDATE chat_balloons SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  }
  return getChatBalloonById(id);
}

function deleteChatBalloon(id) {
  db.prepare('DELETE FROM chat_balloons WHERE id = ?').run(Number(id));
}

function getTicketBalloonIds(ticketId) {
  return db
    .prepare('SELECT balloon_id FROM ticket_balloons WHERE ticket_id = ? ORDER BY added_at ASC')
    .all(Number(ticketId))
    .map((r) => Number(r.balloon_id));
}

function setTicketBalloon(ticketId, balloonId, attach = true, addedBy = 'manual') {
  const tid = Number(ticketId);
  const bid = Number(balloonId);
  if (attach) {
    db.prepare('INSERT OR IGNORE INTO ticket_balloons (ticket_id, balloon_id, added_by, added_at) VALUES (?, ?, ?, ?)').run(
      tid,
      bid,
      addedBy === 'auto' ? 'auto' : 'manual',
      Date.now()
    );
  } else {
    db.prepare('DELETE FROM ticket_balloons WHERE ticket_id = ? AND balloon_id = ?').run(tid, bid);
  }
  return getTicketById(tid);
}

function formatBalloonItemRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    balloon_id: r.balloon_id,
    ticket_id: r.ticket_id ?? null,
    wa_id: r.wa_id || '',
    session_name: r.session_name || '',
    session_label: r.session_label || r.session_name || '',
    contact_name: r.contact_name || '',
    contact_phone: r.contact_phone || '',
    sender_name: r.sender_name || '',
    from_me: Boolean(r.from_me),
    message_type: r.message_type || 'chat',
    body: r.body || '',
    media_url: r.media_url || null,
    media_mime: r.media_mime || null,
    media_filename: r.media_filename || null,
    note: r.note || '',
    msg_timestamp: Number(r.msg_timestamp || 0),
    added_by: r.added_by || 'manual',
    created_by_user_id: r.created_by_user_id ?? null,
    created_by_name: r.created_by_name || '',
    status: r.status || 'open',
    resolved_by_name: r.resolved_by_name || '',
    resolved_at: r.resolved_at ?? null,
    created_at: Number(r.created_at || 0),
  };
}

function getBalloonItemById(id) {
  const row = db.prepare('SELECT * FROM balloon_items WHERE id = ?').get(Number(id));
  return formatBalloonItemRow(row);
}

function addMessagesToBalloon({ balloonId, ticket, messages = [], note = '', addedBy = 'manual', actor = null } = {}) {
  const bid = Number(balloonId);
  const cfg = ticket?.session_name ? getSessionConfig(ticket.session_name) : null;
  const sessionLabel = cfg?.label || ticket?.session_label || ticket?.session_name || '';
  const cleanNote = String(note || '').trim().slice(0, 500);
  const sorted = [...(messages || [])].filter(Boolean).sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
  const now = Date.now();
  const outItems = [];
  let addedCount = 0;

  for (const m of sorted) {
    const waId = String(m.wa_id || '').trim();
    const existing = waId
      ? db.prepare('SELECT * FROM balloon_items WHERE balloon_id = ? AND wa_id = ?').get(bid, waId)
      : null;

    if (existing) {
      db.prepare(
        `UPDATE balloon_items
         SET status = 'open',
             note = CASE WHEN ? != '' THEN ? ELSE note END,
             created_at = ?,
             resolved_by_name = '',
             resolved_at = NULL
         WHERE id = ?`
      ).run(cleanNote, cleanNote, now, existing.id);
      outItems.push(getBalloonItemById(existing.id));
    } else {
      const info = db
        .prepare(
          `INSERT INTO balloon_items (
            balloon_id, ticket_id, wa_id, session_name, session_label,
            contact_name, contact_phone, sender_name, from_me,
            message_type, body, media_url, media_mime, media_filename,
            note, msg_timestamp, added_by, created_by_user_id, created_by_name,
            status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
        )
        .run(
          bid,
          ticket?.id ?? null,
          waId,
          ticket?.session_name || m.session_name || '',
          sessionLabel,
          ticket?.contact_name || ticket?.contact_phone || 'Contato',
          ticket?.contact_phone || '',
          m.sender_name || '',
          m.from_me ? 1 : 0,
          m.type || 'chat',
          m.body || '',
          m.media_url || null,
          m.media_mime || null,
          m.media_filename || null,
          cleanNote,
          Number(m.timestamp || 0),
          addedBy === 'auto' ? 'auto' : 'manual',
          actor?.id ?? null,
          actor?.name || (addedBy === 'auto' ? 'Automático' : ''),
          now
        );
      addedCount += 1;
      outItems.push(getBalloonItemById(info.lastInsertRowid));
    }
  }
  return { items: outItems, addedCount };
}

function listBalloonItems({ balloonId, status = 'open', limit = 200, scopeCondoId = null } = {}) {
  const safeLimit = Math.min(400, Math.max(1, Number(limit || 200)));
  const where = ['bi.balloon_id = ?'];
  const params = [Number(balloonId)];
  if (status === 'resolved') where.push("bi.status = 'resolved'");
  else if (status !== 'all') where.push("bi.status = 'open'");
  if (scopeCondoId && Number(scopeCondoId) > 0) {
    const cid = Number(scopeCondoId);
    where.push(`(
      EXISTS (SELECT 1 FROM tickets tk WHERE tk.id = bi.ticket_id AND tk.condo_id = ?)
      OR EXISTS (SELECT 1 FROM session_configs sc WHERE sc.session_name = bi.session_name AND sc.condo_id = ?)
    )`);
    params.push(cid, cid);
  }
  const orderSql = status === 'resolved' ? 'ORDER BY bi.resolved_at DESC, bi.id DESC' : 'ORDER BY bi.created_at DESC, bi.id DESC';
  return db
    .prepare(`SELECT bi.* FROM balloon_items bi WHERE ${where.join(' AND ')} ${orderSql} LIMIT ?`)
    .all(...params, safeLimit)
    .map(formatBalloonItemRow);
}

function resolveBalloonItem(id, actor = null) {
  db.prepare(
    "UPDATE balloon_items SET status = 'resolved', resolved_by_name = ?, resolved_at = ? WHERE id = ?"
  ).run(actor?.name || 'Operador', Date.now(), Number(id));
  return getBalloonItemById(id);
}

function reopenBalloonItem(id) {
  db.prepare(
    "UPDATE balloon_items SET status = 'open', resolved_by_name = '', resolved_at = NULL WHERE id = ?"
  ).run(Number(id));
  return getBalloonItemById(id);
}

function deleteBalloonItem(id) {
  db.prepare('DELETE FROM balloon_items WHERE id = ?').run(Number(id));
}

function autoRouteTicketToBalloons(ticketId, text, savedMsg = null) {
  const norm = normalizeMatchText(text);
  if (!norm || norm.length < 2) return [];
  const balloons = db.prepare('SELECT * FROM chat_balloons WHERE auto_route = 1').all().map(formatBalloonRow);
  const ticket = getTicketById(Number(ticketId));
  const matched = [];
  for (const b of balloons) {
    if (!b.keywords) continue;
    const terms = String(b.keywords)
      .split(/[,;\n]+/)
      .map((t) => normalizeMatchText(t).trim())
      .filter((t) => t.length >= 2);
    if (!terms.length) continue;
    if (terms.some((term) => norm.includes(term))) {
      db.prepare('INSERT OR IGNORE INTO ticket_balloons (ticket_id, balloon_id, added_by, added_at) VALUES (?, ?, ?, ?)').run(
        Number(ticketId),
        b.id,
        'auto',
        Date.now()
      );
      if (savedMsg && ticket) {
        addMessagesToBalloon({
          balloonId: b.id,
          ticket,
          messages: [savedMsg],
          addedBy: 'auto',
          actor: { id: null, name: 'Automático' },
        });
      }
      matched.push(b);
    }
  }
  return matched;
}

function getTicketById(id) {
  const row = db
    .prepare(
      `SELECT t.*, u.name AS assigned_user_name, c.name AS condo_name, c.color AS condo_color,
              bs.name AS stage_name, bs.color AS stage_color,
              sc.label AS session_label
       FROM tickets t
       LEFT JOIN users u ON u.id = t.assigned_user_id
       LEFT JOIN condos c ON c.id = t.condo_id
       LEFT JOIN board_stages bs ON bs.id = t.stage_id
       LEFT JOIN session_configs sc ON sc.session_name = t.session_name
       WHERE t.id = ?`
    )
    .get(id);
  return enrichTicket(row);
}

// Resolves a ticket for incoming presence events even when WhatsApp emits @c.us for an @lid ticket
// or toggles Brazil's 9th mobile digit (55 + DDD + 9 + 8 digits <-> 55 + DDD + 8 digits)
function findTicketForPresence(sessionName, chatId) {
  if (!sessionName || !chatId) return null;
  const exact = db
    .prepare('SELECT id, chat_id, contact_phone, is_group FROM tickets WHERE session_name = ? AND chat_id = ? LIMIT 1')
    .get(sessionName, chatId);
  if (exact) return exact;

  const digits = String(chatId).split('@')[0].replace(/\D/g, '');
  if (!digits) return null;

  const variants = new Set([digits]);
  if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
    variants.add(digits.slice(0, 4) + digits.slice(5)); // 12-digit BR variant
  } else if (digits.startsWith('55') && digits.length === 12) {
    variants.add(digits.slice(0, 4) + '9' + digits.slice(4)); // 13-digit BR variant
  }

  for (const d of variants) {
    const found = db
      .prepare(
        `SELECT id, chat_id, contact_phone, is_group
         FROM tickets
         WHERE session_name = ? AND is_group = 0
           AND (contact_phone = ? OR chat_id = ? OR chat_id = ?)
         ORDER BY last_message_at DESC
         LIMIT 1`
      )
      .get(sessionName, d, `${d}@c.us`, `${d}@lid`);
    if (found) return found;
  }
  return null;
}

function upsertTicketFromChat({
  sessionName,
  chatId,
  contactName = '',
  isGroup = false,
  lastMessageText = '',
  lastMessageAt = Date.now(),
  incrementUnread = false,
  isOutbound = false,
}) {
  const existing = db
    .prepare('SELECT * FROM tickets WHERE session_name = ? AND chat_id = ?')
    .get(sessionName, chatId);
  const phone = isGroup ? '' : String(chatId || '').split('@')[0];

  if (!existing) {
    const firstStage = db.prepare('SELECT id FROM board_stages ORDER BY position ASC LIMIT 1').get();
    const sessCfg = getSessionConfig(sessionName);
    const res = db
      .prepare(
        `INSERT INTO tickets (
          session_name, chat_id, contact_name, contact_phone, is_group, status, priority,
          condo_id, stage_id, unread_count, last_message_text, last_message_at, first_inbound_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sessionName,
        chatId,
        contactName || phone,
        phone,
        isGroup ? 1 : 0,
        'waiting',
        'normal',
        sessCfg?.condo_id || null,
        firstStage ? firstStage.id : null,
        incrementUnread ? 1 : 0,
        lastMessageText,
        lastMessageAt,
        isOutbound ? null : lastMessageAt
      );
    return { ticket: getTicketById(res.lastInsertRowid), isNew: true };
  }

  let nextStatus = existing.status;
  if (!isOutbound && existing.status === 'resolved') {
    nextStatus = 'waiting';
  }

  let firstInboundAt = existing.first_inbound_at;
  let firstResponseMs = existing.first_response_ms;
  if (!isOutbound && !firstInboundAt) {
    firstInboundAt = lastMessageAt;
  }
  if (isOutbound && firstInboundAt && !firstResponseMs && lastMessageAt >= firstInboundAt) {
    firstResponseMs = lastMessageAt - firstInboundAt;
  }

  const isPlaceholder = (v) => !v || v === phone || v === chatId || String(v).includes('@');
  const nextName = !isPlaceholder(contactName)
    ? contactName
    : !isPlaceholder(existing.contact_name)
      ? existing.contact_name
      : existing.contact_name || phone;
  const nextUnread = incrementUnread ? (existing.unread_count || 0) + 1 : existing.unread_count || 0;
  const nextLastAt = Math.max(existing.last_message_at || 0, lastMessageAt || 0);
  const nextLastText = lastMessageText || existing.last_message_text;

  db.prepare(
    `UPDATE tickets
     SET contact_name = ?, status = ?, unread_count = ?, last_message_text = ?,
         last_message_at = ?, first_inbound_at = ?, first_response_ms = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(nextName, nextStatus, nextUnread, nextLastText, nextLastAt, firstInboundAt, firstResponseMs, existing.id);

  return { ticket: getTicketById(existing.id), isNew: false };
}

function listTickets({ status, sessionName, condoId, scopeCondoId = null, priority, search } = {}) {
  // Only real chats (never channels/broadcasts/bots); groups hidden unless ignore_groups=0.
  const where = [
    "t.chat_id NOT LIKE '%@newsletter'",
    "t.chat_id NOT LIKE '%@broadcast'",
    "t.chat_id NOT LIKE '%@bot'",
    'NOT (t.is_group = 1 AND COALESCE(sc.ignore_groups, 1) = 1)',
  ];
  const params = [];

  if (scopeCondoId && Number(scopeCondoId) > 0) {
    where.push('(t.condo_id = ? OR sc.condo_id = ?)');
    params.push(Number(scopeCondoId), Number(scopeCondoId));
  }
  if (status && status !== 'all') {
    where.push('t.status = ?');
    params.push(status);
  }
  if (sessionName && sessionName !== 'all') {
    where.push('t.session_name = ?');
    params.push(sessionName);
  }
  if (condoId) {
    where.push('t.condo_id = ?');
    params.push(Number(condoId));
  }
  if (priority && priority !== 'all') {
    where.push('t.priority = ?');
    params.push(priority);
  }
  if (search) {
    where.push(
      '(LOWER(t.contact_name) LIKE ? OR LOWER(t.contact_phone) LIKE ? OR LOWER(t.unit_info) LIKE ? OR LOWER(t.last_message_text) LIKE ?)'
    );
    const q = `%${search.toLowerCase()}%`;
    params.push(q, q, q, q);
  }

  const sql = `
    SELECT t.*, u.name AS assigned_user_name, c.name AS condo_name, c.color AS condo_color,
           bs.name AS stage_name, bs.color AS stage_color,
           sc.label AS session_label
    FROM tickets t
    LEFT JOIN users u ON u.id = t.assigned_user_id
    LEFT JOIN condos c ON c.id = t.condo_id
    LEFT JOIN board_stages bs ON bs.id = t.stage_id
    LEFT JOIN session_configs sc ON sc.session_name = t.session_name
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY
      CASE WHEN t.priority = 'emergency' AND t.status != 'resolved' THEN 0 ELSE 1 END ASC,
      t.last_message_at DESC,
      t.id DESC
    LIMIT 2000
  `;
  return enrichTicketsBatch(db.prepare(sql).all(...params));
}

function updateTicket(id, patch) {
  const allowed = ['status', 'priority', 'assigned_user_id', 'condo_id', 'stage_id', 'unit_info', 'unread_count', 'contact_name', 'contact_phone', 'avatar_url', 'last_auto_reply_at', 'last_human_reply_at'];
  const nonNullStrings = new Set(['unit_info', 'contact_name', 'contact_phone', 'avatar_url']);
  const sets = [];
  const params = [];

  for (const key of allowed) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`);
      if (nonNullStrings.has(key)) {
        params.push(patch[key] == null ? '' : String(patch[key]));
      } else {
        params.push(patch[key] === '' ? null : patch[key]);
      }
    }
  }
  if (!sets.length) return getTicketById(id);

  sets.push(`updated_at = datetime('now')`);
  params.push(id);
  db.prepare(`UPDATE tickets SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getTicketById(id);
}

function setTicketTag(ticketId, tagId, attach = true) {
  if (attach) {
    db.prepare('INSERT OR IGNORE INTO ticket_tags (ticket_id, tag_id) VALUES (?, ?)').run(ticketId, tagId);
  } else {
    db.prepare('DELETE FROM ticket_tags WHERE ticket_id = ? AND tag_id = ?').run(ticketId, tagId);
  }
  return getTicketById(ticketId);
}

function listNotes(ticketId) {
  return db
    .prepare(
      `SELECT n.*, u.name AS user_name FROM notes n
       LEFT JOIN users u ON u.id = n.user_id
       WHERE n.ticket_id = ? ORDER BY n.id DESC`
    )
    .all(ticketId);
}

function createNote({ ticketId, userId, content }) {
  const res = db.prepare('INSERT INTO notes (ticket_id, user_id, content) VALUES (?, ?, ?)').run(ticketId, userId, content);
  return db
    .prepare(
      `SELECT n.*, u.name AS user_name FROM notes n
       LEFT JOIN users u ON u.id = n.user_id WHERE n.id = ?`
    )
    .get(res.lastInsertRowid);
}

function saveMessage(msg) {
  const existing = db.prepare('SELECT * FROM messages WHERE wa_id = ?').get(msg.wa_id);
  if (existing) {
    if (msg.media_url && !existing.media_url) {
      db.prepare('UPDATE messages SET media_url = ?, media_mime = ?, media_filename = ? WHERE id = ?').run(
        msg.media_url,
        msg.media_mime || null,
        msg.media_filename || null,
        existing.id
      );
      return db.prepare('SELECT * FROM messages WHERE id = ?').get(existing.id);
    }
    return existing;
  }

  const res = db
    .prepare(
      `INSERT INTO messages (
        wa_id, ticket_id, session_name, chat_id, from_me, sender_name, type, body,
        media_url, media_mime, media_filename, quoted_wa_id, quoted_body, ack, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      msg.wa_id,
      msg.ticket_id,
      msg.session_name,
      msg.chat_id,
      msg.from_me ? 1 : 0,
      msg.sender_name || '',
      msg.type || 'chat',
      msg.body || '',
      msg.media_url || null,
      msg.media_mime || null,
      msg.media_filename || null,
      msg.quoted_wa_id || null,
      msg.quoted_body || null,
      msg.ack ?? (msg.from_me ? 1 : 0),
      msg.timestamp || Date.now()
    );

  return db.prepare('SELECT * FROM messages WHERE id = ?').get(res.lastInsertRowid);
}

function updateMessageMedia(waId, { media_url, media_mime, media_filename }) {
  const row = db.prepare('SELECT * FROM messages WHERE wa_id = ?').get(waId);
  if (!row) return null;
  db.prepare('UPDATE messages SET media_url = ?, media_mime = ?, media_filename = ? WHERE id = ?').run(
    media_url || null,
    media_mime || null,
    media_filename || null,
    row.id
  );
  const updated = db.prepare('SELECT * FROM messages WHERE id = ?').get(row.id);
  return updated ? { ...updated, from_me: Boolean(updated.from_me) } : null;
}

function updateMessageAck(waId, ack) {
  const row = db.prepare('SELECT * FROM messages WHERE wa_id = ?').get(waId);
  if (!row) return null;
  if (ack > (row.ack || 0)) {
    db.prepare('UPDATE messages SET ack = ? WHERE id = ?').run(ack, row.id);
    return db.prepare('SELECT * FROM messages WHERE id = ?').get(row.id);
  }
  return row;
}

function getMessageByWaId(waId) {
  const row = db.prepare('SELECT * FROM messages WHERE wa_id = ?').get(waId);
  return row ? { ...row, from_me: Boolean(row.from_me), deleted: Boolean(row.deleted) } : null;
}

function updateMessageReaction(waId, reaction) {
  db.prepare('UPDATE messages SET reaction = ? WHERE wa_id = ?').run(reaction || '', waId);
  return getMessageByWaId(waId);
}

function setMessageSender(waId, user) {
  if (!waId || !user) return null;
  db.prepare('UPDATE messages SET sent_by_user_id = ?, sent_by_user_name = ? WHERE wa_id = ?').run(
    user.id || null,
    user.name || user.email || '',
    waId
  );
  return getMessageByWaId(waId);
}

// Non-destructive soft-delete: preserves original text & media intact for Supervisor audit!
function markMessageDeleted(waId, { actor = null, scope = 'me' } = {}) {
  const now = Date.now();
  db.prepare(
    `UPDATE messages
     SET deleted = 1,
         deleted_by_user_id = ?,
         deleted_by_user_name = ?,
         deleted_at = ?,
         deleted_scope = ?
     WHERE wa_id = ?`
  ).run(
    actor?.id || null,
    actor?.name || actor?.email || (scope === 'remote' ? 'WhatsApp (celular/contato)' : 'Sistema'),
    now,
    scope || 'me',
    waId
  );
  const updated = getMessageByWaId(waId);
  if (updated?.ticket_id) {
    const latest = db
      .prepare('SELECT wa_id FROM messages WHERE ticket_id = ? ORDER BY timestamp DESC, id DESC LIMIT 1')
      .get(updated.ticket_id);
    if (latest && latest.wa_id === waId) {
      db.prepare("UPDATE tickets SET last_message_text = ?, updated_at = datetime('now') WHERE id = ?").run(
        '🚫 Mensagem apagada',
        updated.ticket_id
      );
    }
  }
  return updated;
}

function sanitizeMessageForRole(msg, roleOrCanAudit) {
  if (!msg) return msg;
  const formatted = { ...msg, from_me: Boolean(msg.from_me), deleted: Boolean(msg.deleted) };
  const canAudit = roleOrCanAudit === true || roleOrCanAudit === 'admin';
  if (canAudit) return formatted;
  if (formatted.deleted) {
    return {
      ...formatted,
      body: '🚫 Mensagem apagada',
      media_url: null,
      media_mime: null,
      media_filename: null,
      quoted_body: null,
      reaction: '',
      sent_by_user_id: null,
      sent_by_user_name: '',
      deleted_by_user_id: null,
      deleted_by_user_name: '',
      deleted_at: null,
      deleted_scope: '',
    };
  }
  const isBotMsg = formatted.from_me && formatted.sent_by_user_name === 'Robô Automático';
  return {
    ...formatted,
    sent_by_user_id: null,
    sent_by_user_name: isBotMsg ? 'Robô Automático' : '',
  };
}

function listMessagesByTicket(ticketId, limit = 80, roleOrCanAudit = 'admin') {
  const rows = db
    .prepare('SELECT * FROM messages WHERE ticket_id = ? ORDER BY timestamp DESC, id DESC LIMIT ?')
    .all(ticketId, limit);
  return rows.reverse().map((r) => sanitizeMessageForRole(r, roleOrCanAudit));
}

// --- Audit Trail (Immutable log for Supervisors / Admins) ---
function createAuditLog(entry = {}) {
  const now = entry.created_at || Date.now();
  const res = db
    .prepare(
      `INSERT INTO audit_logs (
        action, actor_user_id, actor_name, actor_email, actor_role,
        session_name, session_label, ticket_id, chat_id, contact_name, contact_phone,
        wa_id, message_type, original_body, original_media_url, original_media_mime,
        original_media_filename, original_from_me, original_sender_name, original_timestamp,
        delete_scope, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(entry.action || 'event'),
      entry.actor_user_id ?? null,
      String(entry.actor_name || ''),
      String(entry.actor_email || ''),
      String(entry.actor_role || ''),
      String(entry.session_name || ''),
      String(entry.session_label || ''),
      entry.ticket_id ?? null,
      String(entry.chat_id || ''),
      String(entry.contact_name || ''),
      String(entry.contact_phone || ''),
      String(entry.wa_id || ''),
      String(entry.message_type || ''),
      String(entry.original_body || ''),
      entry.original_media_url || null,
      entry.original_media_mime || null,
      entry.original_media_filename || null,
      entry.original_from_me ? 1 : 0,
      String(entry.original_sender_name || ''),
      Number(entry.original_timestamp || 0),
      String(entry.delete_scope || ''),
      typeof entry.details_json === 'string' ? entry.details_json : JSON.stringify(entry.details || {}),
      now
    );
  return db.prepare('SELECT * FROM audit_logs WHERE id = ?').get(res.lastInsertRowid);
}

function listAuditLogs({ action = 'all', actorUserId = null, sessionName = 'all', search = '', days = 30, limit = 200 } = {}) {
  const where = [];
  const params = [];

  if (action && action !== 'all') {
    if (action === 'deletions') {
      where.push("action IN ('message_delete_everyone', 'message_delete_me', 'message_revoked_remote')");
    } else if (action === 'pins') {
      where.push("action IN ('pin_create', 'pin_append', 'pin_resolve', 'pin_reopen', 'pin_delete')");
    } else if (action === 'system') {
      where.push("action NOT IN ('message_delete_everyone', 'message_delete_me', 'message_revoked_remote')");
    } else {
      where.push('action = ?');
      params.push(action);
    }
  }
  if (actorUserId) {
    where.push('actor_user_id = ?');
    params.push(Number(actorUserId));
  }
  if (sessionName && sessionName !== 'all') {
    where.push('session_name = ?');
    params.push(sessionName);
  }
  if (days && Number(days) > 0) {
    const cutoff = Date.now() - Number(days) * 24 * 60 * 60 * 1000;
    where.push('created_at >= ?');
    params.push(cutoff);
  }
  if (search && String(search).trim()) {
    const q = `%${String(search).trim().toLowerCase()}%`;
    where.push(
      '(LOWER(original_body) LIKE ? OR LOWER(actor_name) LIKE ? OR LOWER(actor_email) LIKE ? OR LOWER(contact_name) LIKE ? OR LOWER(contact_phone) LIKE ? OR LOWER(session_label) LIKE ?)'
    );
    params.push(q, q, q, q, q, q);
  }

  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const safeLimit = Math.min(500, Math.max(10, Number(limit || 200)));
  const logs = db
    .prepare(`SELECT * FROM audit_logs ${clause} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(...params, safeLimit)
    .map((r) => ({ ...r, original_from_me: Boolean(r.original_from_me) }));

  const last24h = Date.now() - 24 * 60 * 60 * 1000;
  const stats = db
    .prepare(
      `SELECT
        COUNT(*) AS total_all,
        SUM(CASE WHEN action IN ('message_delete_everyone','message_delete_me','message_revoked_remote') THEN 1 ELSE 0 END) AS total_deletions,
        SUM(CASE WHEN action IN ('message_delete_everyone','message_delete_me','message_revoked_remote') AND created_at >= ? THEN 1 ELSE 0 END) AS deletions_24h,
        SUM(CASE WHEN action = 'message_delete_everyone' THEN 1 ELSE 0 END) AS deleted_everyone,
        SUM(CASE WHEN action = 'message_delete_me' THEN 1 ELSE 0 END) AS deleted_me,
        SUM(CASE WHEN action = 'message_revoked_remote' THEN 1 ELSE 0 END) AS revoked_remote
       FROM audit_logs`
    )
    .get(last24h);

  const topActor =
    db
      .prepare(
        `SELECT actor_name, actor_email, COUNT(*) AS count
         FROM audit_logs
         WHERE action IN ('message_delete_everyone','message_delete_me') AND actor_name != ''
         GROUP BY actor_user_id, actor_name
         ORDER BY count DESC
         LIMIT 1`
      )
      .get() || null;

  return { logs, stats: { ...stats, topActor } };
}

function getAuditLogById(id) {
  return db.prepare('SELECT * FROM audit_logs WHERE id = ?').get(Number(id)) || null;
}

function deleteAuditLog(id, { purgeChat = true } = {}) {
  const row = getAuditLogById(id);
  if (!row) return null;

  db.prepare('DELETE FROM audit_logs WHERE id = ?').run(row.id);

  let purgedWaId = '';
  const isMsgDeletion = ['message_delete_everyone', 'message_delete_me', 'message_revoked_remote'].includes(row.action);
  if (purgeChat && isMsgDeletion && row.wa_id) {
    const res = db.prepare('DELETE FROM messages WHERE wa_id = ? AND deleted = 1').run(row.wa_id);
    if (res.changes > 0) purgedWaId = row.wa_id;
  }

  let orphanMediaUrl = '';
  if (row.original_media_url && String(row.original_media_url).startsWith('/media/')) {
    const refMsg = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE media_url = ?').get(row.original_media_url)?.c || 0;
    const refAud = db.prepare('SELECT COUNT(*) AS c FROM audit_logs WHERE original_media_url = ?').get(row.original_media_url)?.c || 0;
    const refPin = db.prepare('SELECT COUNT(*) AS c FROM pinned_notes WHERE media_url = ?').get(row.original_media_url)?.c || 0;
    if (refMsg === 0 && refAud === 0 && refPin === 0) {
      orphanMediaUrl = row.original_media_url;
    }
  }

  return { deleted: row, purgedWaId, orphanMediaUrl };
}

// --- AI Copilot Cache & Condo Rules (Manual Inteligente dos Condomínios) ---
function getAiCache(cacheKey) {
  const row = db.prepare('SELECT * FROM ai_cache WHERE cache_key = ?').get(String(cacheKey || ''));
  if (!row) return null;
  try {
    return {
      cache_key: row.cache_key,
      kind: row.kind,
      provider: row.provider,
      created_at: row.created_at,
      result: JSON.parse(row.result_json || '{}'),
    };
  } catch {
    return null;
  }
}

function setAiCache(cacheKey, kind, resultObj, provider = '') {
  db.prepare(
    `INSERT INTO ai_cache (cache_key, kind, result_json, provider, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       kind = excluded.kind,
       result_json = excluded.result_json,
       provider = excluded.provider,
       created_at = excluded.created_at`
  ).run(String(cacheKey), String(kind || ''), JSON.stringify(resultObj || {}), String(provider || ''), Date.now());
}

function getAiCacheBatch(waIds = []) {
  const clean = Array.from(new Set((waIds || []).map((id) => String(id || '').trim()).filter(Boolean))).slice(0, 120);
  if (!clean.length) return {};
  const keys = [];
  for (const id of clean) {
    keys.push(`transcribe:${id}`, `photo:${id}`);
  }
  const placeholders = keys.map(() => '?').join(',');
  const rows = db.prepare(`SELECT cache_key, kind, result_json, provider FROM ai_cache WHERE cache_key IN (${placeholders})`).all(...keys);
  const out = {};
  for (const row of rows) {
    const colon = row.cache_key.indexOf(':');
    if (colon < 0) continue;
    const waId = row.cache_key.slice(colon + 1);
    try {
      const parsed = JSON.parse(row.result_json || '{}');
      out[waId] = { ...parsed, kind: row.kind, provider: row.provider, cached: true };
    } catch {}
  }
  return out;
}

// --- Radar Inteligente de Atendimento (Antecipação & Escudo Sem Resposta) ---
const VALID_RADAR_URGENCIES = new Set(['urgent', 'warn', 'normal', 'none']);

function parseRadarRow(row) {
  if (!row) return null;
  let extracted = [];
  try {
    const parsed = JSON.parse(row.extracted_json || '[]');
    if (Array.isArray(parsed)) extracted = parsed;
  } catch {}
  return {
    ticket_id: Number(row.ticket_id),
    needs_reply: Boolean(row.needs_reply),
    urgency: VALID_RADAR_URGENCIES.has(row.urgency) ? row.urgency : 'normal',
    category: String(row.category || ''),
    cat_icon: String(row.cat_icon || ''),
    summary: String(row.summary || ''),
    extracted,
    draft_normal: String(row.draft_normal || ''),
    draft_calm: String(row.draft_calm || ''),
    condo_rule_matched: String(row.condo_rule_matched || ''),
    pin_suggestion: String(row.pin_suggestion || ''),
    waiting_since: Number(row.waiting_since || 0),
    last_msg_wa_id: String(row.last_msg_wa_id || ''),
    status: String(row.status || 'ready'),
    provider: String(row.provider || ''),
    updated_at: Number(row.updated_at || 0),
  };
}

function getTicketRadar(ticketId) {
  const row = db.prepare('SELECT * FROM ticket_radar WHERE ticket_id = ?').get(Number(ticketId));
  return parseRadarRow(row);
}

function listTicketRadars(limit = 300, { scopeCondoId = null } = {}) {
  const cutoff = Date.now() - 48 * 60 * 60 * 1000;
  const where = ["(r.needs_reply = 1 OR r.status = 'analyzing' OR r.updated_at >= ?)"];
  const params = [cutoff];
  if (scopeCondoId && Number(scopeCondoId) > 0) {
    where.push('(t.condo_id = ? OR sc.condo_id = ?)');
    params.push(Number(scopeCondoId), Number(scopeCondoId));
  }
  const rows = db
    .prepare(
      `SELECT r.* FROM ticket_radar r
       INNER JOIN tickets t ON t.id = r.ticket_id
       LEFT JOIN session_configs sc ON sc.session_name = t.session_name
       WHERE ${where.join(' AND ')}
       ORDER BY r.needs_reply DESC,
         CASE r.urgency WHEN 'urgent' THEN 0 WHEN 'warn' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC,
         r.waiting_since ASC
       LIMIT ?`
    )
    .all(...params, Math.min(500, Math.max(10, Number(limit) || 300)));
  return rows.map(parseRadarRow).filter(Boolean);
}

function upsertTicketRadar(ticketId, data = {}) {
  const tid = Number(ticketId);
  if (!tid) return null;
  const cur = getTicketRadar(tid);
  const now = Date.now();
  const needsReply = data.needs_reply !== undefined ? (data.needs_reply ? 1 : 0) : cur?.needs_reply ? 1 : 0;
  const urgency = VALID_RADAR_URGENCIES.has(data.urgency) ? data.urgency : needsReply ? cur?.urgency || 'normal' : 'none';
  const extracted = Array.isArray(data.extracted)
    ? data.extracted
        .filter((x) => x && x.label && x.value)
        .slice(0, 8)
        .map((x) => ({ label: String(x.label).slice(0, 40), value: String(x.value).slice(0, 120) }))
    : cur?.extracted || [];
  const waitingSince =
    data.waiting_since !== undefined
      ? Number(data.waiting_since || 0)
      : needsReply
        ? cur?.waiting_since || now
        : 0;

  db.prepare(
    `INSERT INTO ticket_radar (
       ticket_id, needs_reply, urgency, category, cat_icon, summary, extracted_json,
       draft_normal, draft_calm, condo_rule_matched, pin_suggestion,
       waiting_since, last_msg_wa_id, status, provider, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(ticket_id) DO UPDATE SET
       needs_reply = excluded.needs_reply,
       urgency = excluded.urgency,
       category = excluded.category,
       cat_icon = excluded.cat_icon,
       summary = excluded.summary,
       extracted_json = excluded.extracted_json,
       draft_normal = excluded.draft_normal,
       draft_calm = excluded.draft_calm,
       condo_rule_matched = excluded.condo_rule_matched,
       pin_suggestion = excluded.pin_suggestion,
       waiting_since = excluded.waiting_since,
       last_msg_wa_id = excluded.last_msg_wa_id,
       status = excluded.status,
       provider = excluded.provider,
       updated_at = excluded.updated_at`
  ).run(
    tid,
    needsReply,
    urgency,
    String(data.category !== undefined ? data.category : cur?.category || '').slice(0, 40),
    String(data.cat_icon !== undefined ? data.cat_icon : cur?.cat_icon || '').slice(0, 12),
    String(data.summary !== undefined ? data.summary : cur?.summary || '').slice(0, 220),
    JSON.stringify(extracted),
    String(data.draft_normal !== undefined ? data.draft_normal : cur?.draft_normal || '').slice(0, 900),
    String(data.draft_calm !== undefined ? data.draft_calm : cur?.draft_calm || '').slice(0, 900),
    String(data.condo_rule_matched !== undefined ? data.condo_rule_matched : cur?.condo_rule_matched || '').slice(0, 120),
    String(data.pin_suggestion !== undefined ? data.pin_suggestion : cur?.pin_suggestion || '').slice(0, 220),
    waitingSince,
    String(data.last_msg_wa_id !== undefined ? data.last_msg_wa_id : cur?.last_msg_wa_id || '').slice(0, 180),
    String(data.status || 'ready').slice(0, 24),
    String(data.provider !== undefined ? data.provider : cur?.provider || '').slice(0, 24),
    now
  );
  return getTicketRadar(tid);
}

function markTicketRadarAnswered(ticketId) {
  const tid = Number(ticketId);
  const cur = getTicketRadar(tid);
  if (!cur) return null;
  return upsertTicketRadar(tid, {
    needs_reply: false,
    urgency: 'none',
    category: 'Respondida',
    cat_icon: '✅',
    summary: 'Respondida pela portaria',
    draft_normal: '',
    draft_calm: '',
    waiting_since: 0,
    status: 'answered',
  });
}

function dismissTicketRadar(ticketId) {
  const tid = Number(ticketId);
  if (!tid) return null;
  return upsertTicketRadar(tid, {
    needs_reply: false,
    urgency: 'none',
    category: 'Sem pendência',
    cat_icon: '✅',
    summary: 'Marcada sem pendência pelo operador',
    draft_normal: '',
    draft_calm: '',
    waiting_since: 0,
    status: 'dismissed',
  });
}

function listUnansweredCandidateTickets({ ignoreGroups = true, limit = 8 } = {}) {
  const maxRows = Math.min(20, Math.max(1, Number(limit) || 8));
  const groupWhere = ignoreGroups ? 'AND t.is_group = 0' : '';
  return db
    .prepare(
      `SELECT t.*, COALESCE(sc.label, t.session_name) AS session_label
       FROM tickets t
       LEFT JOIN session_configs sc ON sc.session_name = t.session_name
       WHERE t.chat_id NOT LIKE '%@newsletter'
         AND t.chat_id NOT LIKE '%@broadcast'
         AND t.chat_id NOT LIKE '%@bot'
         AND NOT (t.is_group = 1 AND COALESCE(sc.ignore_groups, 1) = 1)
         ${groupWhere}
         AND EXISTS (
           SELECT 1 FROM messages m
           WHERE m.ticket_id = t.id AND m.deleted = 0
             AND m.id = (SELECT MAX(m2.id) FROM messages m2 WHERE m2.ticket_id = t.id AND m2.deleted = 0)
             AND m.from_me = 0
         )
       ORDER BY t.unread_count DESC, t.last_message_at DESC
       LIMIT ?`
    )
    .all(maxRows);
}

function listCondoRules() {
  return db.prepare('SELECT * FROM condo_rules ORDER BY name COLLATE NOCASE ASC, id ASC').all();
}

function getCondoRuleById(id) {
  return db.prepare('SELECT * FROM condo_rules WHERE id = ?').get(Number(id)) || null;
}

function upsertCondoRule({ id = null, name, keywords = '', rules_text = '', updated_by = '' } = {}) {
  const cleanName = String(name || '').trim().slice(0, 120);
  const cleanKw = String(keywords || '').trim().slice(0, 300);
  const cleanRules = String(rules_text || '').trim().slice(0, 4000);
  if (!cleanName) throw new Error('Informe o nome do condomínio ou manual.');
  if (!cleanRules) throw new Error('Informe as regras/procedimentos do condomínio.');
  const now = Date.now();
  if (id && getCondoRuleById(id)) {
    db.prepare('UPDATE condo_rules SET name = ?, keywords = ?, rules_text = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(
      cleanName,
      cleanKw,
      cleanRules,
      String(updated_by || ''),
      now,
      Number(id)
    );
    return getCondoRuleById(id);
  }
  const res = db
    .prepare('INSERT INTO condo_rules (name, keywords, rules_text, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(cleanName, cleanKw, cleanRules, String(updated_by || ''), now);
  return getCondoRuleById(res.lastInsertRowid);
}

function deleteCondoRule(id) {
  db.prepare('DELETE FROM condo_rules WHERE id = ?').run(Number(id));
}

// --- Pinned Notes / Shift Handoff Balloons (Passagem de Plantão) ---
const VALID_PIN_PRIORITIES = new Set(['urgent', 'warn', 'normal']);

function normalizePinPriority(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  return VALID_PIN_PRIORITIES.has(clean) ? clean : 'normal';
}

function parseLinkedTickets(rawJson) {
  try {
    const arr = typeof rawJson === 'string' ? JSON.parse(rawJson || '[]') : Array.isArray(rawJson) ? rawJson : [];
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x) => x && Number(x.ticket_id))
      .map((x, i) => ({
        item_id: String(x.item_id || (x.wa_id ? `msg:${x.wa_id}` : `tk:${Number(x.ticket_id)}:${i}`)),
        ticket_id: Number(x.ticket_id),
        wa_id: String(x.wa_id || ''),
        session_name: String(x.session_name || ''),
        session_label: String(x.session_label || x.session_name || ''),
        contact_name: String(x.contact_name || x.contact_phone || 'Contato'),
        contact_phone: String(x.contact_phone || ''),
        message_type: String(x.message_type || 'chat'),
        preview: String(x.preview || ''),
        media_url: x.media_url || null,
        media_mime: x.media_mime || null,
        media_filename: x.media_filename || null,
        timestamp: Number(x.timestamp || 0),
        from_me: Boolean(x.from_me),
        sender_name: String(x.sender_name || ''),
        done: Boolean(x.done),
        done_by: String(x.done_by || ''),
        done_at: Number(x.done_at || 0),
      }));
  } catch {
    return [];
  }
}

function formatPinnedNote(row) {
  if (!row) return null;
  const linked = parseLinkedTickets(row.linked_tickets_json);
  return {
    ...row,
    linked_tickets: linked,
  };
}

function getPinnedNoteById(id) {
  return formatPinnedNote(db.prepare('SELECT * FROM pinned_notes WHERE id = ?').get(Number(id)) || null);
}

function listPinnedNotes({ status = 'open', limit = 100, scopeCondoId = null } = {}) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit || 100)));
  const where = [];
  const params = [];
  if (status === 'resolved') {
    where.push("p.status = 'resolved'");
  } else if (status !== 'all') {
    where.push("p.status = 'open'");
  }
  if (scopeCondoId && Number(scopeCondoId) > 0) {
    const cid = Number(scopeCondoId);
    where.push(`(
      (p.ticket_id IS NULL AND p.session_name = '')
      OR EXISTS (SELECT 1 FROM tickets tk WHERE tk.id = p.ticket_id AND tk.condo_id = ?)
      OR EXISTS (SELECT 1 FROM session_configs sc WHERE sc.session_name = p.session_name AND sc.condo_id = ?)
    )`);
    params.push(cid, cid);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderSql =
    status === 'resolved'
      ? 'ORDER BY p.resolved_at DESC, p.id DESC'
      : status === 'all'
        ? "ORDER BY CASE p.status WHEN 'open' THEN 0 ELSE 1 END ASC, CASE p.priority WHEN 'urgent' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END ASC, p.created_at DESC, p.id DESC"
        : "ORDER BY CASE p.priority WHEN 'urgent' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END ASC, p.created_at DESC, p.id DESC";
  return db
    .prepare(`SELECT p.* FROM pinned_notes p ${whereSql} ${orderSql} LIMIT ?`)
    .all(...params, safeLimit)
    .map(formatPinnedNote);
}

function createPinnedNote(data = {}) {
  const now = Date.now();
  const priority = normalizePinPriority(data.priority);
  const waId = String(data.wa_id || '').trim();
  const note = String(data.note || '').trim().slice(0, 500);
  const preview = String(data.message_preview || '').trim().slice(0, 800);
  const contactName = String(data.contact_name || '').trim().slice(0, 120) || 'Recado de Plantão';
  const actor = data.actor || {};
  const linkedTickets = parseLinkedTickets(data.linked_tickets || []);

  // Avoid duplicate open balloons for the exact same single WhatsApp message (unless creating a multi-chat group)
  if (waId && linkedTickets.length <= 1) {
    const existing = db.prepare("SELECT * FROM pinned_notes WHERE wa_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(waId);
    if (existing) {
      const mergedLinked = linkedTickets.length ? linkedTickets : parseLinkedTickets(existing.linked_tickets_json);
      db.prepare(
        `UPDATE pinned_notes
         SET priority = ?, note = ?, linked_tickets_json = ?, created_by_user_id = ?, created_by_name = ?, created_by_role = ?, created_at = ?
         WHERE id = ?`
      ).run(
        priority,
        note || existing.note,
        JSON.stringify(mergedLinked),
        actor.id ?? existing.created_by_user_id,
        String(actor.name || actor.email || existing.created_by_name || 'Operador'),
        String(actor.role || existing.created_by_role || 'operator'),
        now,
        existing.id
      );
      return { pin: getPinnedNoteById(existing.id), updated: true };
    }
  }

  const res = db
    .prepare(
      `INSERT INTO pinned_notes (
        ticket_id, wa_id, session_name, session_label, contact_name, contact_phone,
        message_type, message_preview, media_url, media_mime, media_filename,
        note, priority, status,
        created_by_user_id, created_by_name, created_by_role, created_at, linked_tickets_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`
    )
    .run(
      data.ticket_id ? Number(data.ticket_id) : null,
      waId,
      String(data.session_name || ''),
      String(data.session_label || ''),
      contactName,
      String(data.contact_phone || ''),
      String(data.message_type || 'chat'),
      preview,
      data.media_url || null,
      data.media_mime || null,
      data.media_filename || null,
      note,
      priority,
      actor.id ?? null,
      String(actor.name || actor.email || 'Operador'),
      String(actor.role || 'operator'),
      now,
      JSON.stringify(linkedTickets)
    );

  return { pin: getPinnedNoteById(res.lastInsertRowid), updated: false };
}

function appendItemsToPin(pinId, newItems = [], { note = '', priority = null, actor = {} } = {}) {
  const cur = getPinnedNoteById(pinId);
  if (!cur) return null;

  // Ensure legacy single-item pin is preserved inside linked_tickets before appending more items
  const existing = cur.linked_tickets && cur.linked_tickets.length
    ? [...cur.linked_tickets]
    : cur.ticket_id
      ? [
          {
            item_id: cur.wa_id ? `msg:${cur.wa_id}` : `tk:${cur.ticket_id}`,
            ticket_id: cur.ticket_id,
            wa_id: cur.wa_id || '',
            session_name: cur.session_name || '',
            session_label: cur.session_label || cur.session_name || '',
            contact_name: cur.contact_name || cur.contact_phone || 'Contato',
            contact_phone: cur.contact_phone || '',
            message_type: cur.message_type || 'chat',
            preview: cur.message_preview || '',
            media_url: cur.media_url || null,
            media_mime: cur.media_mime || null,
            media_filename: cur.media_filename || null,
            timestamp: cur.created_at || 0,
            from_me: false,
            sender_name: '',
            done: false,
            done_by: '',
            done_at: 0,
          },
        ]
      : [];

  const parsedNew = parseLinkedTickets(newItems);
  let addedCount = 0;
  for (const item of parsedNew) {
    const dup = existing.some(
      (e) =>
        (item.wa_id && e.wa_id === item.wa_id) ||
        (!item.wa_id && !e.wa_id && e.ticket_id === item.ticket_id)
    );
    if (!dup) {
      existing.push(item);
      addedCount += 1;
    }
  }

  // Upgrade priority only if new priority is more urgent
  const prioRank = { urgent: 0, warn: 1, normal: 2 };
  const nextPrio =
    priority && VALID_PIN_PRIORITIES.has(priority) && (prioRank[priority] ?? 2) < (prioRank[cur.priority] ?? 2)
      ? priority
      : cur.priority;

  const cleanNote = String(note || '').trim().slice(0, 500);
  const nextNote =
    cleanNote && cleanNote !== cur.note
      ? cur.note
        ? `${cur.note} | ${cleanNote}`.slice(0, 500)
        : cleanNote
      : cur.note;

  // Refresh contact_name nicely if multiple distinct contacts are now in this balloon
  const uniqueContacts = [];
  for (const it of existing) {
    if (it.contact_name && !uniqueContacts.includes(it.contact_name)) uniqueContacts.push(it.contact_name);
  }
  let nextContactName = cur.contact_name;
  if (uniqueContacts.length > 1 && (uniqueContacts.includes(cur.contact_name) || /^\d+ conversas \(/.test(cur.contact_name))) {
    const head = uniqueContacts.slice(0, 2).join(', ');
    const extra = uniqueContacts.length > 2 ? ` +${uniqueContacts.length - 2}` : '';
    nextContactName = `${uniqueContacts.length} conversas (${head}${extra})`.slice(0, 120);
  }

  db.prepare(
    `UPDATE pinned_notes
     SET contact_name = ?, note = ?, priority = ?, linked_tickets_json = ?, status = 'open', resolved_by_user_id = NULL, resolved_by_name = '', resolved_at = 0
     WHERE id = ?`
  ).run(nextContactName, nextNote, nextPrio, JSON.stringify(existing), cur.id);

  return { pin: getPinnedNoteById(cur.id), addedCount };
}

function togglePinnedTicketDone(pinId, target, actor = {}) {
  const cur = getPinnedNoteById(pinId);
  if (!cur) return null;
  const itemId = typeof target === 'object' && target ? String(target.itemId || '') : '';
  const tid = typeof target === 'object' && target ? Number(target.ticketId || 0) : Number(target || 0);
  const linked = cur.linked_tickets || [];
  const idx = itemId
    ? linked.findIndex((x) => x.item_id === itemId)
    : linked.findIndex((x) => Number(x.ticket_id) === tid);
  if (idx < 0) return cur;
  const nextDone = !linked[idx].done;
  linked[idx] = {
    ...linked[idx],
    done: nextDone,
    done_by: nextDone ? String(actor.name || actor.email || 'Operador') : '',
    done_at: nextDone ? Date.now() : 0,
  };
  db.prepare('UPDATE pinned_notes SET linked_tickets_json = ? WHERE id = ?').run(JSON.stringify(linked), cur.id);
  return getPinnedNoteById(cur.id);
}

function resolvePinnedNote(id, actor = {}) {
  const cur = getPinnedNoteById(id);
  if (!cur) return null;
  db.prepare(
    `UPDATE pinned_notes
     SET status = 'resolved', resolved_by_user_id = ?, resolved_by_name = ?, resolved_at = ?
     WHERE id = ?`
  ).run(
    actor.id ?? null,
    String(actor.name || actor.email || 'Operador'),
    Date.now(),
    cur.id
  );
  return getPinnedNoteById(cur.id);
}

function reopenPinnedNote(id) {
  const cur = getPinnedNoteById(id);
  if (!cur) return null;
  db.prepare(
    `UPDATE pinned_notes
     SET status = 'open', resolved_by_user_id = NULL, resolved_by_name = '', resolved_at = 0
     WHERE id = ?`
  ).run(cur.id);
  return getPinnedNoteById(cur.id);
}

function deletePinnedNote(id) {
  const cur = getPinnedNoteById(id);
  if (!cur) return false;
  db.prepare('DELETE FROM pinned_notes WHERE id = ?').run(cur.id);
  return true;
}

function getMetrics() {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const last24hMs = Date.now() - 24 * 60 * 60 * 1000;

  const visibleTicketWhere = `
    t.chat_id NOT LIKE '%@newsletter'
    AND t.chat_id NOT LIKE '%@broadcast'
    AND t.chat_id NOT LIKE '%@bot'
    AND NOT (t.is_group = 1 AND COALESCE(sc.ignore_groups, 1) = 1)
  `;

  const ticketTotals = db
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN t.status = 'waiting' THEN 1 ELSE 0 END) AS waiting,
        SUM(CASE WHEN t.status = 'open' THEN 1 ELSE 0 END) AS open,
        SUM(CASE WHEN t.status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
        SUM(CASE WHEN t.priority = 'emergency' AND t.status != 'resolved' THEN 1 ELSE 0 END) AS emergencies,
        SUM(CASE WHEN t.unread_count > 0 THEN 1 ELSE 0 END) AS unread_chats,
        COALESCE(SUM(t.unread_count), 0) AS unread_messages,
        SUM(CASE WHEN t.is_group = 1 THEN 1 ELSE 0 END) AS group_chats,
        SUM(CASE WHEN t.is_group = 0 THEN 1 ELSE 0 END) AS direct_chats,
        AVG(CASE WHEN t.first_response_ms > 0 AND t.first_response_ms <= 7200000 THEN t.first_response_ms ELSE NULL END) AS avg_first_response_ms
       FROM tickets t
       LEFT JOIN session_configs sc ON sc.session_name = t.session_name
       WHERE ${visibleTicketWhere}`
    )
    .get();

  const messageTotals = db
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN from_me = 0 THEN 1 ELSE 0 END) AS inbound,
        SUM(CASE WHEN from_me = 1 THEN 1 ELSE 0 END) AS outbound,
        SUM(CASE WHEN timestamp >= ? THEN 1 ELSE 0 END) AS today_total,
        SUM(CASE WHEN timestamp >= ? AND from_me = 0 THEN 1 ELSE 0 END) AS today_inbound,
        SUM(CASE WHEN timestamp >= ? AND from_me = 1 THEN 1 ELSE 0 END) AS today_outbound,
        SUM(CASE WHEN timestamp >= ? THEN 1 ELSE 0 END) AS last24h_total,
        SUM(CASE WHEN timestamp >= ? AND from_me = 0 THEN 1 ELSE 0 END) AS last24h_inbound,
        SUM(CASE WHEN timestamp >= ? AND from_me = 1 THEN 1 ELSE 0 END) AS last24h_outbound
       FROM messages`
    )
    .get(todayMs, todayMs, todayMs, last24hMs, last24hMs, last24hMs);

  const bySessionTickets = db
    .prepare(
      `SELECT
        t.session_name AS session_name,
        COALESCE(sc.label, t.session_name) AS label,
        COUNT(t.id) AS chats,
        SUM(CASE WHEN t.unread_count > 0 THEN 1 ELSE 0 END) AS unread_chats,
        COALESCE(SUM(t.unread_count), 0) AS unread_messages,
        MAX(t.last_message_at) AS last_message_at
       FROM tickets t
       LEFT JOIN session_configs sc ON sc.session_name = t.session_name
       WHERE ${visibleTicketWhere}
       GROUP BY t.session_name
       ORDER BY chats DESC`
    )
    .all();

  const bySessionMsgs = db
    .prepare(
      `SELECT
        session_name,
        COUNT(*) AS total_messages,
        SUM(CASE WHEN timestamp >= ? AND from_me = 0 THEN 1 ELSE 0 END) AS inbound_today,
        SUM(CASE WHEN timestamp >= ? AND from_me = 1 THEN 1 ELSE 0 END) AS outbound_today,
        SUM(CASE WHEN timestamp >= ? AND from_me = 0 THEN 1 ELSE 0 END) AS inbound_24h,
        SUM(CASE WHEN timestamp >= ? AND from_me = 1 THEN 1 ELSE 0 END) AS outbound_24h
       FROM messages
       GROUP BY session_name`
    )
    .all(todayMs, todayMs, last24hMs, last24hMs);

  const msgMap = new Map(bySessionMsgs.map((r) => [r.session_name, r]));
  const bySessionDetailed = bySessionTickets.map((row) => {
    const m = msgMap.get(row.session_name) || {};
    return {
      session_name: row.session_name,
      label: row.label || row.session_name,
      chats: Number(row.chats || 0),
      unread_chats: Number(row.unread_chats || 0),
      unread_messages: Number(row.unread_messages || 0),
      inbound_today: Number(m.inbound_today || 0),
      outbound_today: Number(m.outbound_today || 0),
      inbound_24h: Number(m.inbound_24h || 0),
      outbound_24h: Number(m.outbound_24h || 0),
      total_messages: Number(m.total_messages || 0),
      last_message_at: Number(row.last_message_at || 0),
    };
  });

  // Hourly activity over the last 24 hours (ordered oldest hour -> current hour)
  const recentMsgs = db
    .prepare(`SELECT from_me, timestamp FROM messages WHERE timestamp >= ?`)
    .all(last24hMs);

  const nowDate = new Date();
  nowDate.setMinutes(0, 0, 0);
  const currentHourMs = nowDate.getTime();
  const hourlyBuckets = [];
  const bucketIndex = new Map();
  for (let i = 23; i >= 0; i--) {
    const ts = currentHourMs - i * 3600000;
    const h = new Date(ts).getHours();
    const entry = {
      hour: String(h).padStart(2, '0') + 'h',
      inbound: 0,
      outbound: 0,
      total: 0,
    };
    bucketIndex.set(ts, entry);
    hourlyBuckets.push(entry);
  }
  for (const row of recentMsgs) {
    const d = new Date(Number(row.timestamp || 0));
    d.setMinutes(0, 0, 0);
    const b = bucketIndex.get(d.getTime());
    if (b) {
      if (row.from_me) b.outbound += 1;
      else b.inbound += 1;
      b.total += 1;
    }
  }

  const pendingUnread = db
    .prepare(
      `SELECT
        t.id, t.session_name, COALESCE(sc.label, t.session_name) AS session_label,
        t.contact_name, t.contact_phone, t.chat_id, t.avatar_url, t.is_group,
        t.last_message_text, t.last_message_at, t.unread_count
       FROM tickets t
       LEFT JOIN session_configs sc ON sc.session_name = t.session_name
       WHERE ${visibleTicketWhere} AND t.unread_count > 0
       ORDER BY t.last_message_at DESC
       LIMIT 8`
    )
    .all();

  return {
    tickets: ticketTotals,
    messages: messageTotals,
    bySessionDetailed,
    hourly24h: hourlyBuckets,
    pendingUnread,
  };
}

module.exports = {
  db,
  DB_PATH,
  DATA_DIR,
  PERMISSION_KEYS,
  DEFAULT_OPERATOR_PERMISSIONS,
  resolvePermissions,
  hasPermission,
  countActiveAdmins,
  normalizeLogin,
  isValidLogin,
  getUserByLogin,
  getUserByEmail,
  getUserById,
  getUserByIdWithHash,
  listUsers,
  createUser,
  updateUser,
  bumpUserTokenVersion,
  updateUserPassword,
  deleteUser,
  listCondos,
  createCondo,
  getSessionConfig,
  listSessionConfigs,
  upsertSessionConfig,
  deleteSessionData,
  runInTransaction,
  upsertContactsBatch,
  listContacts,
  ensureTicketForContact,
  listTags,
  createTag,
  listBoardStages,
  listQuickReplies,
  createQuickReply,
  deleteQuickReply,
  listAutoRules,
  createAutoRule,
  updateAutoRule,
  deleteAutoRule,
  listWebhooks,
  createWebhook,
  deleteWebhook,
  getTicketById,
  listChatBalloons,
  getChatBalloonById,
  createChatBalloon,
  updateChatBalloon,
  deleteChatBalloon,
  setTicketBalloon,
  autoRouteTicketToBalloons,
  addMessagesToBalloon,
  listBalloonItems,
  getBalloonItemById,
  resolveBalloonItem,
  reopenBalloonItem,
  deleteBalloonItem,
  findTicketForPresence,
  upsertTicketFromChat,
  listTickets,
  updateTicket,
  setTicketTag,
  listNotes,
  createNote,
  saveMessage,
  updateMessageMedia,
  updateMessageAck,
  getMessageByWaId,
  updateMessageReaction,
  setMessageSender,
  markMessageDeleted,
  sanitizeMessageForRole,
  listMessagesByTicket,
  createAuditLog,
  listAuditLogs,
  getAuditLogById,
  deleteAuditLog,
  getAiCache,
  setAiCache,
  getAiCacheBatch,
  getTicketRadar,
  listTicketRadars,
  upsertTicketRadar,
  markTicketRadarAnswered,
  dismissTicketRadar,
  listUnansweredCandidateTickets,
  listCondoRules,
  getCondoRuleById,
  upsertCondoRule,
  deleteCondoRule,
  getPinnedNoteById,
  listPinnedNotes,
  createPinnedNote,
  appendItemsToPin,
  togglePinnedTicketDone,
  resolvePinnedNote,
  reopenPinnedNote,
  deletePinnedNote,
  getMetrics,
};
