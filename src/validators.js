const path = require('path');

const DANGEROUS_EXTENSIONS = new Set([
  '.exe', '.msi', '.bat', '.cmd', '.ps1', '.vbs', '.vbe', '.js', '.jse',
  '.wsf', '.wsh', '.scr', '.pif', '.com', '.cpl', '.hta', '.dll', '.sys',
  '.reg', '.lnk', '.jar', '.sh', '.html', '.htm', '.xhtml', '.svg', '.xml',
  '.php', '.asp', '.aspx',
]);

const MB = 1024 * 1024;
const AUDIO_EXTS = new Set(['.ogg', '.oga', '.opus', '.mp3', '.m4a', '.wav', '.webm', '.aac']);
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.3gp']);
const DOC_EXTS = new Set(['.pdf', '.txt', '.csv', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.rtf', '.zip']);
const ZIP_CONTAINER_EXTS = new Set(['.zip', '.docx', '.xlsx', '.pptx', '.odt', '.ods']);

const VALID_TICKET_STATUS = new Set(['waiting', 'open', 'resolved']);
const VALID_PRIORITIES = new Set(['low', 'normal', 'high', 'emergency']);
const VALID_RULE_TYPES = new Set(['keyword', 'welcome', 'off_hours', 'after_hours', 'greeting', 'away']);

function sanitizeFilename(raw, fallback = 'arquivo') {
  const base = path.basename(String(raw || '').trim() || fallback);
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
  if (cleaned.length <= 120) return cleaned;
  const ext = path.extname(cleaned).slice(0, 12);
  const stem = cleaned.slice(0, Math.max(1, 120 - ext.length));
  return stem + ext;
}

function extractBase64Payload(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const dataUrlMatch = trimmed.match(/^data:([^;,]+)?(?:;[^,]+)?;base64,([\s\S]+)$/i);
  if (dataUrlMatch) {
    return { mime: String(dataUrlMatch[1] || '').toLowerCase().trim(), b64: dataUrlMatch[2].replace(/\s+/g, '') };
  }
  return { mime: '', b64: trimmed.replace(/\s+/g, '') };
}

function calcDecodedSize(b64) {
  const len = b64.length;
  if (!len) return 0;
  let pad = 0;
  if (b64.endsWith('==')) pad = 2;
  else if (b64.endsWith('=')) pad = 1;
  return Math.max(0, Math.floor((len * 3) / 4) - pad);
}

function hasDangerousMagicBytes(buf) {
  if (!buf || buf.length < 2) return '';
  // PE/MZ executable (Windows .exe/.dll/.scr)
  if (buf[0] === 0x4d && buf[1] === 0x5a) return 'executable_mz';
  // ELF executable
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return 'executable_elf';
  // HTML / SVG / Script sniffing on head bytes
  const headText = buf.subarray(0, Math.min(buf.length, 256)).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase();
  if (
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script') ||
    headText.startsWith('<svg')
  ) {
    return 'active_markup';
  }
  return '';
}

function matchesExpectedMagic(ext, buf) {
  if (!buf || buf.length < 4) return false;
  if (ext === '.pdf') return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  if (ext === '.png') return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (ext === '.jpg' || ext === '.jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === '.gif') {
    const h = buf.subarray(0, 4).toString('ascii');
    return h === 'GIF8';
  }
  if (ext === '.webp') {
    return buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (ZIP_CONTAINER_EXTS.has(ext)) {
    return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05) && (buf[3] === 0x04 || buf[3] === 0x06);
  }
  return true;
}

function getMaxBytesForExt(ext, isAudio) {
  if (isAudio) return AUDIO_EXTS.has(ext) ? 12 * MB : 0;
  if (IMAGE_EXTS.has(ext)) return 12 * MB;
  if (AUDIO_EXTS.has(ext)) return 12 * MB;
  if (VIDEO_EXTS.has(ext)) return 25 * MB;
  if (DOC_EXTS.has(ext)) return 20 * MB;
  return 0;
}

function validateUploadedFile({ base64, filename, isAudio = false } = {}) {
  const extracted = extractBase64Payload(base64);
  if (!extracted || !extracted.b64) {
    return { ok: false, error: isAudio ? 'Áudio inválido.' : 'Arquivo inválido.', reason: 'empty_payload' };
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(extracted.b64)) {
    return { ok: false, error: 'Conteúdo codificado inválido.', reason: 'invalid_base64' };
  }

  const cleanName = sanitizeFilename(filename, isAudio ? 'audio.ogg' : 'arquivo');
  const ext = path.extname(cleanName).toLowerCase();

  if (!ext) {
    return { ok: false, error: 'O arquivo precisa ter uma extensão válida.', reason: 'missing_ext' };
  }
  if (DANGEROUS_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Tipo de arquivo bloqueado por segurança (${ext}).`, reason: 'dangerous_ext' };
  }
  if (extracted.mime && /html|javascript|svg|xml|x-msdownload|x-sh|x-bat/i.test(extracted.mime)) {
    return { ok: false, error: 'Tipo MIME bloqueado por segurança.', reason: 'dangerous_mime' };
  }

  const maxBytes = getMaxBytesForExt(ext, isAudio);
  if (!maxBytes) {
    return {
      ok: false,
      error: isAudio
        ? `Formato de áudio não permitido (${ext}).`
        : `Tipo de arquivo não permitido (${ext}). Envie imagens, áudio, vídeo ou documentos comuns.`,
      reason: 'disallowed_ext',
    };
  }

  const sizeBytes = calcDecodedSize(extracted.b64);
  if (sizeBytes <= 0) {
    return { ok: false, error: 'Arquivo vazio.', reason: 'empty_file' };
  }
  if (sizeBytes > maxBytes) {
    const mb = Math.round(maxBytes / MB);
    return { ok: false, error: `Arquivo excede o limite de ${mb} MB para ${ext}.`, reason: 'file_too_large' };
  }

  // Decode head slice (first 512 chars base64 = up to 384 bytes) for magic byte verification
  const headSlice = extracted.b64.slice(0, 512);
  const alignedSlice = headSlice.slice(0, headSlice.length - (headSlice.length % 4));
  const headBuf = Buffer.from(alignedSlice, 'base64');

  const danger = hasDangerousMagicBytes(headBuf);
  if (danger) {
    return { ok: false, error: 'Conteúdo do arquivo bloqueado por segurança (assinatura suspeita).', reason: danger };
  }
  if (!matchesExpectedMagic(ext, headBuf)) {
    return { ok: false, error: `O conteúdo do arquivo não corresponde à extensão ${ext}.`, reason: 'magic_mismatch' };
  }

  return { ok: true, filename: cleanName, ext, sizeBytes };
}

function validateHexColor(c, fallback = '#3b82f6') {
  const s = String(c || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}

function validateHourMM(s) {
  if (s === null || s === undefined) return '';
  const v = String(s).trim();
  if (!v) return '';
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null;
}

function parseOptionalInt(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isInteger(n) || n <= 0) return undefined;
  return n;
}

function sanitizeTicketPatch(body, { scopeCondoId = null } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Dados inválidos.' };
  }
  const patch = {};

  if (body.status !== undefined) {
    const s = String(body.status || '').trim();
    if (!VALID_TICKET_STATUS.has(s)) return { ok: false, error: 'Status de chamado inválido.' };
    patch.status = s;
  }
  if (body.priority !== undefined) {
    const p = String(body.priority || '').trim();
    if (!VALID_PRIORITIES.has(p)) return { ok: false, error: 'Prioridade inválida.' };
    patch.priority = p;
  }
  if (body.assigned_user_id !== undefined) {
    const v = parseOptionalInt(body.assigned_user_id);
    if (v === undefined) return { ok: false, error: 'assigned_user_id inválido.' };
    patch.assigned_user_id = v;
  }
  if (body.condo_id !== undefined) {
    const v = parseOptionalInt(body.condo_id);
    if (v === undefined) return { ok: false, error: 'condo_id inválido.' };
    if (scopeCondoId && v !== Number(scopeCondoId)) {
      return { ok: false, error: 'Sem permissão para transferir chamado para outro condomínio.', forbidden: true };
    }
    patch.condo_id = v;
  }
  if (body.stage_id !== undefined) {
    const v = parseOptionalInt(body.stage_id);
    if (v === undefined) return { ok: false, error: 'stage_id inválido.' };
    patch.stage_id = v;
  }
  if (body.unit_info !== undefined) {
    patch.unit_info = body.unit_info === null ? '' : String(body.unit_info).trim().slice(0, 120);
  }
  if (body.unread_count !== undefined) {
    const n = Number(body.unread_count);
    if (!Number.isInteger(n) || n < 0 || n > 100000) return { ok: false, error: 'unread_count inválido.' };
    patch.unread_count = n;
  }
  if (body.contact_name !== undefined) {
    patch.contact_name = body.contact_name === null ? '' : String(body.contact_name).trim().slice(0, 120);
  }
  if (body.contact_phone !== undefined) {
    patch.contact_phone = body.contact_phone === null ? '' : String(body.contact_phone).trim().slice(0, 40);
  }

  return { ok: true, patch };
}

function sanitizeAutoRulePatch(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Dados inválidos.' };
  }
  const patch = {};

  if (!partial || body.name !== undefined) {
    const name = String(body.name || '').trim().slice(0, 100);
    if (!name) return { ok: false, error: 'Informe o nome da regra.' };
    patch.name = name;
  }
  if (body.rule_type !== undefined) {
    const rt = String(body.rule_type || '').trim();
    if (!VALID_RULE_TYPES.has(rt)) return { ok: false, error: 'Tipo de regra inválido.' };
    patch.rule_type = rt;
  }
  if (body.session_name !== undefined) {
    patch.session_name = String(body.session_name || '*').trim().slice(0, 80) || '*';
  }
  if (body.trigger_keywords !== undefined) {
    patch.trigger_keywords = String(body.trigger_keywords || '').trim().slice(0, 500);
  }
  if (!partial || body.reply_text !== undefined) {
    const txt = String(body.reply_text || '').trim().slice(0, 4000);
    if (!txt) return { ok: false, error: 'Informe o texto da resposta automática.' };
    patch.reply_text = txt;
  }
  if (body.set_priority !== undefined) {
    const p = body.set_priority === null || body.set_priority === '' ? '' : String(body.set_priority).trim();
    if (p && !VALID_PRIORITIES.has(p)) return { ok: false, error: 'Prioridade da regra inválida.' };
    patch.set_priority = p || null;
  }
  if (body.set_tag_id !== undefined) {
    const v = parseOptionalInt(body.set_tag_id);
    if (v === undefined) return { ok: false, error: 'set_tag_id inválido.' };
    patch.set_tag_id = v;
  }
  if (body.start_hour !== undefined) {
    const h = validateHourMM(body.start_hour);
    if (h === null) return { ok: false, error: 'Horário inicial inválido (use HH:MM).' };
    patch.start_hour = h || null;
  }
  if (body.end_hour !== undefined) {
    const h = validateHourMM(body.end_hour);
    if (h === null) return { ok: false, error: 'Horário final inválido (use HH:MM).' };
    patch.end_hour = h || null;
  }
  if (body.cooldown_minutes !== undefined) {
    const n = Number(body.cooldown_minutes);
    if (!Number.isFinite(n) || n < 0 || n > 1440) return { ok: false, error: 'Intervalo (cooldown) inválido (0 a 1440 min).' };
    patch.cooldown_minutes = Math.round(n);
  }
  if (body.active !== undefined) {
    patch.active = Boolean(body.active);
  }

  return { ok: true, patch };
}

module.exports = {
  sanitizeFilename,
  validateUploadedFile,
  sanitizeTicketPatch,
  validateHexColor,
  validateHourMM,
  sanitizeAutoRulePatch,
  parseOptionalInt,
};
