const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { encryptSecret, decryptSecret, isEncryptedSecret } = require('./secretBox');

const ALLOWED_AI_HOSTS = new Set([
  'generativelanguage.googleapis.com',
  'api.groq.com',
]);

const DEFAULT_FEATURES = {
  transcribe: true,
  suggest: true,
  improve: true,
  summarize: true,
  occurrence: true,
  shiftSummary: true,
  ask: true,
  readPhoto: false, // Off by default for privacy on free cloud tiers
  radar: true,
  radarDraft: true,
  radarAutoAudio: true,
  radarIgnoreGroups: true,
};

function stripDiacritics(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function isPureClosingText(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) return true;
  if (raw.includes('?')) return false;
  if (raw.length > 52) return false;
  if (/^\[(figurinha|sticker|reação|reacao)\]$/i.test(raw)) return true;
  // Pure thumbs-up / prayer / check / clap emojis
  const strippedEmoji = raw.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\s!.,;:~-]+/gu, '');
  if (!strippedEmoji) return true;
  const norm = stripDiacritics(raw)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, ' ')
    .replace(/[!.,;:~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return true;
  const token =
    '(?:ok+|okay|blz|beleza|obrigad[oa]|muito obrigad[oa]|mt obrigad[oa]|obg+|obgd|vlw|valeu|show|top+|perfeito|combinado|certo|certinho|entendi|entendido|ta bom|ta bem|tudo bem|tudo certo|de acordo|gratidao|agradeco|brigad[oa]|tmj|maravilha|otim[oa]|excelente|massa|fechou|tranquilo|disponha|igualmente|amem|sim|pode deixar|de nada|pelo retorno|pela ajuda|pela atencao|pelo atendimento|bom trabalho|bom plantao|bom descanso|boa noite|bom dia|boa tarde|abracos?|abraco|abs|portaria|pessoal|equipe|amigo|amiga|querido|querida)';
  const closingRe = new RegExp(`^${token}(?:\\s+${token}){0,4}$`);
  return closingRe.test(norm);
}

function mapRadarCategory(rawCategory, urgency, needsReply) {
  if (!needsReply) return { category: 'Sem pendência', cat_icon: '✅' };
  const norm = stripDiacritics(rawCategory || '');
  if (urgency === 'urgent' || /urgen|emergen|preso|travad|incendi|invas|seguranc/.test(norm)) {
    return { category: 'Urgente', cat_icon: '🚨' };
  }
  if (/acess|visit|uber|prestador|liberac|portao|garagem|veiculo|entrada/.test(norm)) {
    return { category: 'Acesso', cat_icon: '🚗' };
  }
  if (/encomen|entreg|correio|pacote|ifood|mercado|correspond/.test(norm)) {
    return { category: 'Encomenda', cat_icon: '📦' };
  }
  if (/manutenc|ocorr|barulh|vazam|elevador|interfone|camera|defeit|reclam|quebr/.test(norm)) {
    return { category: 'Ocorrência', cat_icon: '🔧' };
  }
  if (/cadast|tag|controle|biometri|chave|facial/.test(norm)) {
    return { category: 'Cadastro', cat_icon: '🔑' };
  }
  return { category: 'Dúvida', cat_icon: '❓' };
}

function isAllowedAiUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return false;
  }
  if (process.env.NODE_ENV === 'test' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
    return u.protocol === 'http:' || u.protocol === 'https:';
  }
  if (u.protocol !== 'https:') return false;
  return ALLOWED_AI_HOSTS.has(u.hostname.toLowerCase());
}

function httpGetJson(rawUrl, { headers = {}, timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!isAllowedAiUrl(rawUrl)) {
      return reject(new Error('Endpoint de IA não permitido por política de segurança.'));
    }
    const u = new URL(rawUrl);
    const client = u.protocol === 'http:' ? http : https;
    const req = client.get(u, { headers, timeout: timeoutMs }, (res) => {
      let size = 0;
      const chunks = [];
      res.on('data', (c) => {
        size += c.length;
        if (size > 2 * 1024 * 1024) {
          res.destroy(new Error('Resposta de modelos excedeu limite.'));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
        let parsed = null;
        try {
          parsed = JSON.parse(text);
        } catch {}
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const msg = parsed?.error?.message || parsed?.message || `HTTP ${res.statusCode}`;
          const err = new Error(msg);
          err.statusCode = res.statusCode;
          return reject(err);
        }
        resolve(parsed);
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Tempo esgotado consultando modelos da IA.')));
    req.on('error', reject);
  });
}

function stripThinkTags(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
}

function httpPostRaw(rawUrl, { headers = {}, bodyBuffer, timeoutMs = 45000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!isAllowedAiUrl(rawUrl)) {
      return reject(new Error('Endpoint de IA não permitido por política de segurança.'));
    }
    const u = new URL(rawUrl);
    const client = u.protocol === 'http:' ? http : https;
    const req = client.request(
      u,
      {
        method: 'POST',
        headers: {
          'Content-Length': bodyBuffer.length,
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        let size = 0;
        const chunks = [];
        res.on('data', (c) => {
          size += c.length;
          if (size > 4 * 1024 * 1024) {
            res.destroy(new Error('Resposta de IA excedeu limite.'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
          let parsed = null;
          try {
            parsed = JSON.parse(text);
          } catch {}
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const msg = parsed?.error?.message || parsed?.message || `HTTP ${res.statusCode}`;
            const err = new Error(msg);
            err.statusCode = res.statusCode;
            return reject(err);
          }
          resolve(parsed !== null ? parsed : text);
        });
        res.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(new Error('Tempo esgotado aguardando resposta da IA.')));
    req.on('error', reject);
    req.write(bodyBuffer);
    req.end();
  });
}

function extractJsonLoose(rawText) {
  const s = String(rawText || '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : s;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {}
    }
    return null;
  }
}

function normalizeMime(mediaMime, filePath) {
  const m = String(mediaMime || '').split(';')[0].trim().toLowerCase();
  if (m && m !== 'application/octet-stream') return m;
  const ext = path.extname(filePath || '').toLowerCase();
  const map = {
    '.ogg': 'audio/ogg',
    '.opus': 'audio/ogg',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.wav': 'audio/wav',
    '.webm': 'audio/webm',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
  };
  return map[ext] || 'audio/ogg';
}

function formatConversationTranscript(messages = [], contactName = 'Contato') {
  return (messages || [])
    .filter((m) => !m.deleted)
    .slice(-28)
    .map((m) => {
      const ts = m.timestamp
        ? new Date(m.timestamp).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
        : '';
      const who = m.from_me ? (m.sent_by_user_name ? `Operador (${m.sent_by_user_name})` : 'Portaria') : m.sender_name || contactName;
      const body = String(m.body || '').trim() || `[${m.type || 'mídia'}]`;
      return `[${ts}] ${who}: ${body}`;
    })
    .join('\n');
}

function formatCondoRulesBlock(condoRules = []) {
  if (!condoRules || !condoRules.length) return '';
  return (
    '\n\nREGRAS INTERNAS DOS CONDOMÍNIOS CADASTRADOS NA CENTRAL:\n' +
    condoRules
      .slice(0, 12)
      .map((r) => `• ${r.name}${r.keywords ? ` (${r.keywords})` : ''}:\n${String(r.rules_text || '').slice(0, 900)}`)
      .join('\n\n')
  );
}

class CopilotService {
  constructor({ dataDir, mediaDir, db }) {
    this.dataDir = dataDir;
    this.mediaDir = mediaDir;
    this.db = db;
    this.configFile = path.join(dataDir, 'copilot-config.json');
    this.config = this.loadConfig();
    this.geminiModelCache = { models: [], fetchedAt: 0 };
    this.groqModelCache = { textModels: [], visionModels: [], whisperModels: [], fetchedAt: 0 };
    this.lastUsedModel = '';
  }

  loadConfig() {
    let saved = {};
    let needsEncryptMigration = false;
    try {
      if (fs.existsSync(this.configFile)) {
        saved = JSON.parse(fs.readFileSync(this.configFile, 'utf8')) || {};
      }
    } catch {}
    const rawGemKey = String(saved.geminiApiKey || '').trim();
    const rawGroqKey = String(saved.groqApiKey || '').trim();
    if ((rawGemKey && !isEncryptedSecret(rawGemKey)) || (rawGroqKey && !isEncryptedSecret(rawGroqKey))) {
      needsEncryptMigration = true;
    }
    const rawGemModel = String(saved.geminiModel || 'auto').trim();
    const geminiModel =
      !rawGemModel || /^gemini-(?:1\.|2\.0|2\.5)/i.test(rawGemModel) ? 'auto' : rawGemModel;
    const loaded = {
      enabled: saved.enabled !== undefined ? Boolean(saved.enabled) : true,
      primaryProvider: saved.primaryProvider === 'groq' ? 'groq' : 'gemini',
      geminiApiKey: String(decryptSecret(rawGemKey) || process.env.WPP_GEMINI_API_KEY || '').trim(),
      groqApiKey: String(decryptSecret(rawGroqKey) || process.env.WPP_GROQ_API_KEY || '').trim(),
      geminiModel,
      groqModel: String(saved.groqModel || 'auto').trim() || 'auto',
      radarUrgentMin: Math.min(60, Math.max(1, Number(saved.radarUrgentMin) || 2)),
      radarNormalMin: Math.min(120, Math.max(1, Number(saved.radarNormalMin) || 5)),
      radarDebounceSec: Math.min(20, Math.max(3, Number(saved.radarDebounceSec) || 8)),
      features: { ...DEFAULT_FEATURES, ...(saved.features || {}) },
    };
    if (needsEncryptMigration) {
      try {
        const persisted = {
          ...loaded,
          geminiApiKey: rawGemKey ? encryptSecret(decryptSecret(rawGemKey)) : '',
          groqApiKey: rawGroqKey ? encryptSecret(decryptSecret(rawGroqKey)) : '',
        };
        if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
        fs.writeFileSync(this.configFile, JSON.stringify(persisted, null, 2), { mode: 0o600 });
      } catch {}
    }
    return loaded;
  }

  saveConfig(patch = {}) {
    const next = { ...this.config, features: { ...this.config.features } };
    if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
    if (patch.primaryProvider !== undefined) {
      next.primaryProvider = patch.primaryProvider === 'groq' ? 'groq' : 'gemini';
    }
    if (patch.geminiApiKey !== undefined) {
      const k = String(patch.geminiApiKey || '').trim();
      if (k === '__CLEAR__') next.geminiApiKey = '';
      else if (k.length > 0) next.geminiApiKey = k;
    }
    if (patch.groqApiKey !== undefined) {
      const k = String(patch.groqApiKey || '').trim();
      if (k === '__CLEAR__') next.groqApiKey = '';
      else if (k.length > 0) next.groqApiKey = k;
    }
    if (patch.geminiModel !== undefined && String(patch.geminiModel).trim()) {
      next.geminiModel = String(patch.geminiModel).trim().slice(0, 60);
    }
    if (patch.groqModel !== undefined && String(patch.groqModel).trim()) {
      next.groqModel = String(patch.groqModel).trim().slice(0, 80);
    }
    if (patch.radarUrgentMin !== undefined) {
      next.radarUrgentMin = Math.min(60, Math.max(1, Number(patch.radarUrgentMin) || 2));
    }
    if (patch.radarNormalMin !== undefined) {
      next.radarNormalMin = Math.min(120, Math.max(1, Number(patch.radarNormalMin) || 5));
    }
    if (patch.radarDebounceSec !== undefined) {
      next.radarDebounceSec = Math.min(20, Math.max(3, Number(patch.radarDebounceSec) || 8));
    }
    if (patch.features && typeof patch.features === 'object') {
      for (const key of Object.keys(DEFAULT_FEATURES)) {
        if (patch.features[key] !== undefined) next.features[key] = Boolean(patch.features[key]);
      }
    }

    this.config = next;
    this.geminiModelCache = { models: [], fetchedAt: 0 };
    this.groqModelCache = { textModels: [], visionModels: [], whisperModels: [], fetchedAt: 0 };
    if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
    const persisted = {
      ...this.config,
      geminiApiKey: encryptSecret(this.config.geminiApiKey),
      groqApiKey: encryptSecret(this.config.groqApiKey),
    };
    fs.writeFileSync(this.configFile, JSON.stringify(persisted, null, 2), { mode: 0o600 });
    return this.getPublicState();
  }

  getPublicState() {
    const hasGeminiKey = Boolean(this.config.geminiApiKey);
    const hasGroqKey = Boolean(this.config.groqApiKey);
    const ready = Boolean(this.config.enabled && (hasGeminiKey || hasGroqKey));
    return {
      enabled: this.config.enabled,
      ready,
      primaryProvider: this.config.primaryProvider,
      hasGeminiKey,
      hasGroqKey,
      geminiModel: this.config.geminiModel,
      groqModel: this.config.groqModel,
      radarUrgentMin: this.config.radarUrgentMin,
      radarNormalMin: this.config.radarNormalMin,
      radarDebounceSec: this.config.radarDebounceSec,
      features: { ...this.config.features },
    };
  }

  ensureFeatureReady(featureKey) {
    if (!this.config.enabled) {
      throw new Error('Copiloto Interno está desativado nas configurações do Supervisor.');
    }
    if (featureKey && this.config.features[featureKey] === false) {
      throw new Error('Esta função do Copiloto está desativada pelo Supervisor.');
    }
    if (!this.config.geminiApiKey && !this.config.groqApiKey) {
      throw new Error('Configure uma chave gratuita (Google Gemini ou Groq — sem cartão) em ✨ Copiloto → Config IA.');
    }
  }

  getProviderOrder() {
    const order = [];
    if (this.config.primaryProvider === 'groq') {
      if (this.config.groqApiKey) order.push('groq');
      if (this.config.geminiApiKey) order.push('gemini');
    } else {
      if (this.config.geminiApiKey) order.push('gemini');
      if (this.config.groqApiKey) order.push('groq');
    }
    return order;
  }

  getGeminiBase() {
    if (process.env.NODE_ENV === 'test' && process.env.WPP_COPILOT_GEMINI_BASE) {
      return process.env.WPP_COPILOT_GEMINI_BASE.replace(/\/+$/, '');
    }
    return 'https://generativelanguage.googleapis.com';
  }

  getGroqBase() {
    if (process.env.NODE_ENV === 'test' && process.env.WPP_COPILOT_GROQ_BASE) {
      return process.env.WPP_COPILOT_GROQ_BASE.replace(/\/+$/, '');
    }
    return 'https://api.groq.com';
  }

  async resolveGeminiModels(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.geminiModelCache.models.length && now - this.geminiModelCache.fetchedAt < 6 * 60 * 60 * 1000) {
      return this.geminiModelCache.models;
    }

    const preferred = [
      'gemini-3.5-flash-lite',
      'gemini-flash-lite-latest',
      'gemini-3.1-flash-lite',
      'gemini-3.1-flash-lite-preview',
      'gemini-3.8-flash',
      'gemini-3.7-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash',
      'gemini-flash-latest',
      'gemini-3-flash-preview',
    ];

    const custom =
      this.config.geminiModel && this.config.geminiModel !== 'auto' ? this.config.geminiModel : '';

    try {
      const data = await httpGetJson(`${this.getGeminiBase()}/v1beta/models`, {
        headers: { 'x-goog-api-key': this.config.geminiApiKey },
        timeoutMs: 15000,
      });
      const allSupported = (Array.isArray(data?.models) ? data.models : [])
        .filter((m) => m && m.name && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => String(m.name).replace(/^models\//, ''));

      const isExcluded = (id) =>
        /embed|imagen|veo|lyria|tts|transcribe|-image|nano-banana|robotics|computer-use|aqa|antigravity|gemma|omni/i.test(id);
      const isLegacy = (id) => /^gemini-(?:1\.|2\.0|2\.5)/i.test(id);

      const liveModern = allSupported.filter((id) => /^gemini-/i.test(id) && !isExcluded(id) && !isLegacy(id));

      const versionScore = (id) => {
        const m = id.match(/gemini-(\d+)(?:\.(\d+))?/i);
        if (!m) return 0;
        return Number(m[1]) * 100 + Number(m[2] || 0);
      };

      const ranked = [];
      if (custom && allSupported.includes(custom) && !isExcluded(custom)) ranked.push(custom);
      for (const p of preferred) {
        if (liveModern.includes(p) && !ranked.includes(p)) ranked.push(p);
      }
      // Automatically adopt future flash-lite models (newest stable first)
      const extraLite = liveModern
        .filter((id) => /flash-lite/i.test(id) && !ranked.includes(id))
        .sort((a, b) => versionScore(b) - versionScore(a) || Number(/preview/i.test(a)) - Number(/preview/i.test(b)));
      for (const id of extraLite) ranked.push(id);

      // Then future standard flash models (newest stable first)
      const extraFlash = liveModern
        .filter((id) => /flash/i.test(id) && !/flash-lite/i.test(id) && !ranked.includes(id))
        .sort((a, b) => versionScore(b) - versionScore(a) || Number(/preview/i.test(a)) - Number(/preview/i.test(b)));
      for (const id of extraFlash) ranked.push(id);

      // Fallback to any remaining non-excluded Gemini model if needed
      for (const id of liveModern) {
        if (!ranked.includes(id)) ranked.push(id);
      }

      this.geminiModelCache = {
        models: ranked.length ? ranked : preferred,
        fetchedAt: now,
      };
    } catch {
      const fallback = custom ? [custom, ...preferred.filter((x) => x !== custom)] : [...preferred];
      if (!fallback.includes('gemini-2.5-flash')) fallback.push('gemini-2.5-flash');
      this.geminiModelCache = {
        models: fallback,
        fetchedAt: now,
      };
    }
    return this.geminiModelCache.models;
  }

  async callGemini({ systemPrompt, userPrompt, inlineData = null, temperature = 0.25, jsonMode = false }) {
    const base = this.getGeminiBase();
    const candidates = (await this.resolveGeminiModels(false)).slice(0, 6);
    const parts = [];
    if (inlineData) {
      parts.push({ inline_data: { mime_type: inlineData.mimeType, data: inlineData.base64 } });
    }
    parts.push({ text: userPrompt });

    let lastErr = null;
    for (const mdl of candidates) {
      const url = `${base}/v1beta/models/${encodeURIComponent(mdl)}:generateContent`;
      const makeRequest = async (useJsonMime) => {
        const body = {
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature,
            maxOutputTokens: 1600,
            ...(useJsonMime ? { responseMimeType: 'application/json' } : {}),
          },
        };
        const data = await httpPostRaw(url, {
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.config.geminiApiKey,
          },
          bodyBuffer: Buffer.from(JSON.stringify(body), 'utf8'),
          timeoutMs: 25000,
        });
        const partsOut = data?.candidates?.[0]?.content?.parts || [];
        const nonThought = partsOut
          .filter((p) => !p.thought && p.text)
          .map((p) => p.text)
          .join('\n')
          .trim();
        const text = stripThinkTags(
          nonThought ||
            partsOut
              .map((p) => p.text || '')
              .join('\n')
              .trim()
        );
        if (!text) throw new Error('Gemini retornou resposta vazia.');
        this.lastUsedModel = mdl;
        return text;
      };

      try {
        return await makeRequest(jsonMode);
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || '');
        const sc = err?.statusCode || 0;
        if (jsonMode && sc === 400 && /json|responseMimeType|mime/i.test(msg)) {
          try {
            return await makeRequest(false);
          } catch (err2) {
            lastErr = err2;
          }
        }
        // Retry next live Gemini model on deprecation (404), high-demand (503/500), per-model quota (429), timeout, or empty output
        if (
          sc === 404 ||
          sc === 429 ||
          sc === 500 ||
          sc === 502 ||
          sc === 503 ||
          sc === 504 ||
          /not found|does not exist|deprecated|no longer available|high demand|overloaded|unavailable|quota|resource_exhausted|tempo esgotado|resposta vazia/i.test(
            msg
          )
        ) {
          continue;
        }
        throw err;
      }
    }
    this.geminiModelCache.fetchedAt = 0;
    throw lastErr || new Error('Nenhum modelo Gemini disponível no momento.');
  }

  async resolveGroqModels(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.groqModelCache.textModels.length && now - this.groqModelCache.fetchedAt < 6 * 60 * 60 * 1000) {
      return this.groqModelCache;
    }

    const preferredText = [
      'openai/gpt-oss-20b',
      'openai/gpt-oss-120b',
      'llama-3.3-70b-versatile',
      'llama-3.1-8b-instant',
      'meta-llama/llama-4-scout-17b-16e-instruct',
      'meta-llama/llama-4-maverick-17b-128e-instruct',
      'qwen/qwen3.8-27b',
      'qwen/qwen3-32b',
    ];
    const preferredVision = [
      'meta-llama/llama-4-scout-17b-16e-instruct',
      'meta-llama/llama-4-maverick-17b-128e-instruct',
      'qwen/qwen3.8-27b',
    ];
    const preferredWhisper = ['whisper-large-v3-turbo', 'whisper-large-v3'];

    try {
      const data = await httpGetJson(`${this.getGroqBase()}/openai/v1/models`, {
        headers: { Authorization: `Bearer ${this.config.groqApiKey}` },
      });
      const activeIds = (Array.isArray(data?.data) ? data.data : [])
        .filter((m) => m && m.id && m.active !== false)
        .map((m) => String(m.id));

      const isExcludedText = (id) =>
        /whisper|guard|safeguard|tts|playai|orpheus|embed|rerank|compound|moderation|speech|audio/i.test(id);

      const liveText = activeIds.filter((id) => !isExcludedText(id));
      const rankedText = [];
      for (const p of preferredText) {
        if (liveText.includes(p)) rankedText.push(p);
      }
      // Also prioritize newer Qwen / GPT-OSS / Llama instruct models returned dynamically by Groq
      for (const id of liveText) {
        if (!rankedText.includes(id) && /gpt-oss|qwen|llama|gemma|mistral|deepseek/i.test(id)) rankedText.push(id);
      }
      for (const id of liveText) {
        if (!rankedText.includes(id)) rankedText.push(id);
      }

      const rankedVision = [];
      for (const p of preferredVision) {
        if (liveText.includes(p)) rankedVision.push(p);
      }
      for (const id of liveText) {
        if (!rankedVision.includes(id) && /vision|vl\b|llama-4|qwen3\.8|qwen2\.5-vl|qwen3-vl/i.test(id)) {
          rankedVision.push(id);
        }
      }

      const liveWhisper = activeIds.filter((id) => /whisper/i.test(id));
      const rankedWhisper = [];
      for (const p of preferredWhisper) {
        if (liveWhisper.includes(p)) rankedWhisper.push(p);
      }
      for (const id of liveWhisper) {
        if (!rankedWhisper.includes(id)) rankedWhisper.push(id);
      }

      this.groqModelCache = {
        textModels: rankedText.length ? rankedText : preferredText,
        visionModels: rankedVision,
        whisperModels: rankedWhisper.length ? rankedWhisper : preferredWhisper,
        fetchedAt: now,
      };
    } catch {
      // Fallback gracefully (e.g., unit test mock without /models endpoint)
      const fallback =
        this.config.groqModel && this.config.groqModel !== 'auto'
          ? [this.config.groqModel, ...preferredText.filter((x) => x !== this.config.groqModel)]
          : preferredText;
      this.groqModelCache = {
        textModels: fallback,
        visionModels: preferredVision,
        whisperModels: preferredWhisper,
        fetchedAt: now,
      };
    }
    return this.groqModelCache;
  }

  async callGroqVision({ systemPrompt, userPrompt, inlineData, temperature = 0.1, jsonMode = false }) {
    const base = this.getGroqBase();
    const url = `${base}/openai/v1/chat/completions`;
    const cache = await this.resolveGroqModels(false);
    const candidates = (cache.visionModels || []).slice(0, 4);
    if (!candidates.length) {
      throw new Error('Nenhum modelo de leitura de imagem disponível nesta conta Groq.');
    }
    const dataUrl = `data:${inlineData.mimeType};base64,${inlineData.base64}`;
    let lastErr = null;

    for (const mdl of candidates) {
      const makeRequest = async (useJsonFormat) => {
        const body = {
          model: mdl,
          temperature,
          max_tokens: 1400,
          ...(useJsonFormat ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: systemPrompt },
            {
              role: 'user',
              content: [
                { type: 'text', text: userPrompt },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
        };
        const data = await httpPostRaw(url, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.config.groqApiKey}`,
          },
          bodyBuffer: Buffer.from(JSON.stringify(body), 'utf8'),
          timeoutMs: 30000,
        });
        const text = stripThinkTags(data?.choices?.[0]?.message?.content || '');
        if (!text) throw new Error('Groq Vision retornou resposta vazia.');
        this.lastUsedModel = mdl;
        return text;
      };

      try {
        return await makeRequest(jsonMode);
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || '');
        const sc = err?.statusCode || 0;
        if (jsonMode && sc === 400 && /json|response_format/i.test(msg)) {
          try {
            return await makeRequest(false);
          } catch (err2) {
            lastErr = err2;
          }
        }
        if (
          sc === 404 ||
          sc === 429 ||
          sc === 503 ||
          /does not exist|not found|decommissioned|must be a string|does not support image/i.test(msg)
        ) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error('Nenhum modelo de visão ativo encontrado na Groq.');
  }

  async callGroqText({ systemPrompt, userPrompt, temperature = 0.25, jsonMode = false }) {
    const base = this.getGroqBase();
    const url = `${base}/openai/v1/chat/completions`;
    const cache = await this.resolveGroqModels(false);
    const candidates = cache.textModels.slice(0, 5);
    let lastErr = null;

    for (const mdl of candidates) {
      const makeRequest = async (useJsonFormat) => {
        const body = {
          model: mdl,
          temperature,
          max_tokens: 1200,
          ...(useJsonFormat ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        };
        const data = await httpPostRaw(url, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.config.groqApiKey}`,
          },
          bodyBuffer: Buffer.from(JSON.stringify(body), 'utf8'),
        });
        const text = stripThinkTags(data?.choices?.[0]?.message?.content || '');
        if (!text) throw new Error('Groq retornou resposta vazia.');
        this.lastUsedModel = mdl;
        return text;
      };

      try {
        return await makeRequest(jsonMode);
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || '');
        // Some models reject strict json_object response_format -> retry once without it
        if (jsonMode && err?.statusCode === 400 && /json|response_format/i.test(msg)) {
          try {
            return await makeRequest(false);
          } catch (err2) {
            lastErr = err2;
          }
        }
        // If model doesn't exist or was decommissioned, try next live model
        if (err?.statusCode === 404 || /does not exist|not found|decommissioned|no access|model/i.test(msg)) {
          continue;
        }
        throw err;
      }
    }
    // Invalidate cache so next attempt re-fetches fresh list from Groq
    this.groqModelCache.fetchedAt = 0;
    throw lastErr || new Error('Nenhum modelo de texto ativo encontrado na sua conta Groq.');
  }

  async callGroqWhisper({ fileBuffer, filename, mimeType }) {
    const base = this.getGroqBase();
    const url = `${base}/openai/v1/audio/transcriptions`;
    const cache = await this.resolveGroqModels(false);
    const candidates = cache.whisperModels.slice(0, 3);
    let lastErr = null;

    for (const mdl of candidates) {
      const boundary = '----CentralZapBoundary' + crypto.randomBytes(8).toString('hex');
      const crlf = '\r\n';
      const chunks = [];
      const addField = (name, val) => {
        chunks.push(Buffer.from(`--${boundary}${crlf}Content-Disposition: form-data; name="${name}"${crlf}${crlf}${val}${crlf}`, 'utf8'));
      };
      addField('model', mdl);
      addField('language', 'pt');
      addField('response_format', 'json');
      chunks.push(
        Buffer.from(
          `--${boundary}${crlf}Content-Disposition: form-data; name="file"; filename="${filename}"${crlf}Content-Type: ${mimeType}${crlf}${crlf}`,
          'utf8'
        )
      );
      chunks.push(fileBuffer);
      chunks.push(Buffer.from(`${crlf}--${boundary}--${crlf}`, 'utf8'));

      try {
        const data = await httpPostRaw(url, {
          headers: {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            Authorization: `Bearer ${this.config.groqApiKey}`,
          },
          bodyBuffer: Buffer.concat(chunks),
        });
        const text = String(data?.text || '').trim();
        if (!text) throw new Error('Whisper não detectou fala neste áudio.');
        return text;
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || '');
        if (err?.statusCode === 404 || /does not exist|not found|decommissioned/i.test(msg)) continue;
        throw err;
      }
    }
    throw lastErr || new Error('Nenhum modelo Whisper disponível na Groq.');
  }

  friendlyAiError(err) {
    const status = err?.statusCode || 0;
    const msg = String(err?.message || 'Erro ao consultar IA.');
    if (status === 429 || /quota|rate limit|resource_exhausted/i.test(msg)) {
      return 'Limite gratuito temporário atingido (custo R$ 0). Aguarde 1 minuto ou configure Gemini e Groq juntos para rotação automática.';
    }
    if (status === 401 || status === 403 || /api key|invalid.*key|unauthorized/i.test(msg)) {
      return 'Chave de API inválida ou sem permissão. Confira em ✨ Copiloto → Config IA.';
    }
    if (status === 503 || /high demand|overloaded|unavailable/i.test(msg)) {
      return 'Serviço de IA gratuito temporariamente sobrecarregado. Tente novamente em alguns segundos.';
    }
    if (status === 404 || /no longer available|not found|decommissioned|does not exist/i.test(msg)) {
      return 'Modelo de IA desatualizado nesta conta. Clique em Testar Conexão em Config IA para atualizar.';
    }
    if (/image must have|unable to process input image|invalid image|unsupported image/i.test(msg)) {
      return 'Não foi possível ler este formato de imagem. Tente novamente com uma foto nítida em JPG ou PNG.';
    }
    // Strip URLs and slashes so server safeErrorMessage never hides the message
    const cleaned = msg
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/[\\/]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return (cleaned || 'Falha temporária ao consultar a IA.').slice(0, 175);
  }

  async runTextWithFallback({ systemPrompt, userPrompt, temperature = 0.25, jsonMode = false }) {
    const order = this.getProviderOrder();
    let lastErr = null;
    for (const provider of order) {
      try {
        const text =
          provider === 'gemini'
            ? await this.callGemini({ systemPrompt, userPrompt, temperature, jsonMode })
            : await this.callGroqText({ systemPrompt, userPrompt, temperature, jsonMode });
        return { text, provider };
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(this.friendlyAiError(lastErr));
  }

  resolveSafeMediaPath(mediaUrl) {
    const safeName = path.basename(String(mediaUrl || ''));
    if (!safeName) throw new Error('Arquivo de mídia inválido.');
    const full = path.resolve(this.mediaDir, safeName);
    const root = path.resolve(this.mediaDir);
    if (!full.startsWith(root + path.sep) || !fs.existsSync(full)) {
      throw new Error('Arquivo de mídia não encontrado no servidor. Sincronize a conversa e tente novamente.');
    }
    const st = fs.statSync(full);
    if (st.size > 15 * 1024 * 1024) {
      throw new Error('Arquivo muito grande para análise (máximo 15 MB).');
    }
    return full;
  }

  async testConnection() {
    this.ensureFeatureReady(null);
    const { text, provider } = await this.runTextWithFallback({
      systemPrompt: 'Responda apenas com a palavra OK.',
      userPrompt: 'Teste de conexão do CentralZap 24h.',
      temperature: 0,
    });
    return { ok: true, provider, model: this.lastUsedModel || '', reply: text.slice(0, 40) };
  }

  async transcribeAudio({ waId, mediaUrl, mediaMime, contactName = 'Contato' }) {
    this.ensureFeatureReady('transcribe');
    const cacheKey = `transcribe:${waId}`;
    const cached = this.db.getAiCache(cacheKey);
    if (cached?.result?.transcript) {
      return { ...cached.result, provider: cached.provider, cached: true };
    }

    const fullPath = this.resolveSafeMediaPath(mediaUrl);
    const fileBuffer = fs.readFileSync(fullPath);
    const mimeType = normalizeMime(mediaMime, fullPath);
    const order = this.getProviderOrder();
    let lastErr = null;

    const extractPrompt = `Você é o Copiloto Interno de uma Portaria Remota 24h (Fox Protege).
Transcreva fielmente o áudio em português do Brasil e extraia um resumo operacional em 1 linha.
Retorne EXATAMENTE este JSON válido:
{
  "summary": "Resumo objetivo em 1 frase para o operador da portaria",
  "transcript": "Transcrição fiel do áudio em português",
  "extracted": [
    { "label": "Nome / Bloco / Placa / Horário / Motivo", "value": "valor encontrado" }
  ]
}
Regras: se não houver dados específicos para "extracted", retorne []. Não invente dados.`;

    for (const provider of order) {
      try {
        let resultObj = null;
        if (provider === 'gemini') {
          const raw = await this.callGemini({
            systemPrompt: 'Você retorna exclusivamente JSON válido em português do Brasil.',
            userPrompt: `${extractPrompt}\nContato que enviou: ${contactName}`,
            inlineData: { mimeType, base64: fileBuffer.toString('base64') },
            temperature: 0.1,
            jsonMode: true,
          });
          const parsed = extractJsonLoose(raw);
          resultObj = {
            summary: String(parsed?.summary || '').trim() || String(raw).slice(0, 220),
            transcript: String(parsed?.transcript || raw || '').trim(),
            extracted: Array.isArray(parsed?.extracted)
              ? parsed.extracted
                  .filter((x) => x && x.label && x.value)
                  .slice(0, 8)
                  .map((x) => ({ label: String(x.label).slice(0, 40), value: String(x.value).slice(0, 120) }))
              : [],
          };
        } else {
          // Groq: Whisper Large v3 Turbo for audio -> Llama for structured summary + extraction!
          const filename = path.basename(fullPath) || 'audio.ogg';
          const transcript = await this.callGroqWhisper({ fileBuffer, filename, mimeType });
          let summary = transcript.slice(0, 180);
          let extracted = [];
          try {
            const rawSum = await this.callGroqText({
              systemPrompt: 'Você retorna exclusivamente JSON válido em português do Brasil.',
              userPrompt: `Com base nesta transcrição de áudio de portaria remota (enviado por ${contactName}):
"${transcript}"

Retorne EXATAMENTE este JSON:
{
  "summary": "Resumo operacional em 1 frase",
  "extracted": [{ "label": "Nome/Apt/Placa/Horário", "value": "valor" }]
}`,
              temperature: 0.1,
              jsonMode: true,
            });
            const parsed = extractJsonLoose(rawSum);
            if (parsed?.summary) summary = String(parsed.summary).trim();
            if (Array.isArray(parsed?.extracted)) {
              extracted = parsed.extracted
                .filter((x) => x && x.label && x.value)
                .slice(0, 8)
                .map((x) => ({ label: String(x.label).slice(0, 40), value: String(x.value).slice(0, 120) }));
            }
          } catch {}
          resultObj = { summary, transcript, extracted };
        }

        this.db.setAiCache(cacheKey, 'transcribe', resultObj, provider);
        return { ...resultObj, provider, cached: false };
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(this.friendlyAiError(lastErr));
  }

  async readPhoto({ waId, mediaUrl, mediaMime, contactName = 'Contato' }) {
    this.ensureFeatureReady('readPhoto');
    const cacheKey = `photo:${waId}`;
    const cached = this.db.getAiCache(cacheKey);
    if (cached?.result?.summary) {
      return { ...cached.result, provider: cached.provider, cached: true };
    }

    const fullPath = this.resolveSafeMediaPath(mediaUrl);
    const fileBuffer = fs.readFileSync(fullPath);
    const mimeType = normalizeMime(mediaMime, fullPath);
    const inlineData = { mimeType, base64: fileBuffer.toString('base64') };
    const systemPrompt = 'Você é um leitor auxiliar de portaria remota e retorna apenas JSON válido em português.';
    const userPrompt = `Analise esta imagem enviada por "${contactName}" para a portaria remota (pode ser placa de veículo, etiqueta de encomenda, ordem de serviço, documento ou aviso).
Retorne EXATAMENTE este JSON:
{
  "summary": "Descrição objetiva em 1 frase do que está na imagem",
  "extracted": [{ "label": "Placa / Empresa / Destinatário / Bloco / Telefone / Data", "value": "texto legível" }]
}
Extraia apenas o que estiver claramente legível.`;

    const order = this.getProviderOrder();
    let lastErr = null;
    for (const provider of order) {
      try {
        const raw =
          provider === 'gemini'
            ? await this.callGemini({ systemPrompt, userPrompt, inlineData, temperature: 0.1, jsonMode: true })
            : await this.callGroqVision({ systemPrompt, userPrompt, inlineData, temperature: 0.1, jsonMode: true });
        const parsed = extractJsonLoose(raw);
        const resultObj = {
          summary: String(parsed?.summary || raw || '').trim(),
          extracted: Array.isArray(parsed?.extracted)
            ? parsed.extracted
                .filter((x) => x && x.label && x.value)
                .slice(0, 10)
                .map((x) => ({ label: String(x.label).slice(0, 40), value: String(x.value).slice(0, 120) }))
            : [],
        };
        this.db.setAiCache(cacheKey, 'photo', resultObj, provider);
        return { ...resultObj, provider, cached: false };
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(this.friendlyAiError(lastErr));
  }

  async suggestReply({ contactName, messages, condoRules = [], tone = 'normal' }) {
    this.ensureFeatureReady('suggest');
    const convo = formatConversationTranscript(messages, contactName);
    if (!convo) throw new Error('Não há mensagens recentes nesta conversa para gerar sugestão.');
    const rulesText = formatCondoRulesBlock(condoRules);
    const toneRule =
      tone === 'diplomatic'
        ? 'Use tom EXTREMAMENTE calmo, empático e diplomático para acalmar um morador insatisfeito e mostrar providência.'
        : 'Use tom educado, objetivo, cordial e profissional de Portaria Remota 24h (Fox Protege).';

    const { text, provider } = await this.runTextWithFallback({
      systemPrompt: `Você é o Copiloto Interno da Portaria Remota 24h (Fox Protege).
Você APENAS redige uma sugestão de mensagem para o operador humano revisar antes de enviar.
${toneRule}
Responda APENAS com o texto pronto da mensagem (sem aspas extras, sem explicação, máximo 3 frases curtas).
Se faltar algum dado necessário (ex.: nome completo, bloco/apto ou documento), peça gentilmente.`,
      userPrompt: `Conversa com "${contactName}":\n${convo}${rulesText}\n\nEscreva a melhor próxima resposta da portaria:`,
      temperature: 0.35,
    });
    return { suggestion: text.replace(/^["']|["']$/g, '').trim(), provider };
  }

  async improveText({ draftText, tone = 'normal', contactName = '' }) {
    this.ensureFeatureReady('improve');
    const clean = String(draftText || '').trim();
    if (!clean) throw new Error('Digite um rascunho na caixa de mensagem para melhorar.');
    const toneRule =
      tone === 'diplomatic'
        ? 'Deixe o texto muito educado, acolhedor e diplomático, ideal para contornar reclamações.'
        : 'Corrija ortografia/pontuação e deixe o texto claro, educado e profissional no padrão de Portaria Remota 24h.';

    const { text, provider } = await this.runTextWithFallback({
      systemPrompt: `Você é revisor de atendimento da Portaria Remota 24h (Fox Protege).
${toneRule}
Mantenha exatamente o sentido original (não invente informações novas). Retorne APENAS o texto melhorado, sem aspas nem comentários.`,
      userPrompt: `Contato: ${contactName || 'Morador'}\nTexto digitado pelo operador: ${clean}`,
      temperature: 0.25,
    });
    return { improved: text.replace(/^["']|["']$/g, '').trim(), provider };
  }

  async summarizeChat({ contactName, sessionLabel, messages, condoRules = [] }) {
    this.ensureFeatureReady('summarize');
    const convo = formatConversationTranscript(messages, contactName);
    if (!convo) throw new Error('Nenhuma mensagem disponível nesta conversa para resumir.');
    const rulesText = formatCondoRulesBlock(condoRules);

    const { text, provider } = await this.runTextWithFallback({
      systemPrompt: 'Você é o Copiloto Interno da Portaria Remota 24h (Fox Protege) e retorna apenas JSON válido em português.',
      userPrompt: `Analise a conversa abaixo com "${contactName}" (Conta: ${sessionLabel || 'WhatsApp'}) e retorne EXATAMENTE este JSON:
{
  "requested": "O que o contato pediu/informou (1-2 frases)",
  "answered": "O que a portaria já respondeu ou resolveu (1 frase)",
  "pending": "O que ainda falta fazer ou acompanhar (ou 'Nada pendente')",
  "urgency": "urgent | warn | normal",
  "suggestedPinNote": "Nota curta (máx 120 chars) pronta para salvar no Balão de Plantão se houver pendência"
}

CONVERSA:
${convo}${rulesText}`,
      temperature: 0.15,
      jsonMode: true,
    });

    const parsed = extractJsonLoose(text) || {};
    return {
      requested: String(parsed.requested || text || '').trim(),
      answered: String(parsed.answered || 'Não identificado').trim(),
      pending: String(parsed.pending || 'Verificar atendimento').trim(),
      urgency: ['urgent', 'warn', 'normal'].includes(parsed.urgency) ? parsed.urgency : 'normal',
      suggestedPinNote: String(parsed.suggestedPinNote || '').trim().slice(0, 200),
      provider,
    };
  }

  async generateOccurrence({ contactName, contactPhone, sessionLabel, messages, operatorName = '' }) {
    this.ensureFeatureReady('occurrence');
    const convo = formatConversationTranscript(messages, contactName);
    if (!convo) throw new Error('Nenhuma mensagem disponível para gerar ocorrência.');
    const today = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

    const { text, provider } = await this.runTextWithFallback({
      systemPrompt: `Você redige Relatórios Formais de Ocorrência de Portaria Remota 24h (Fox Protege) para envio a síndicos e registro em livro de plantão.
Seja objetivo, imparcial, claro e organizado em blocos curtos (sem inventar fatos que não estejam na conversa).`,
      userPrompt: `Gere um Relatório Formal de Ocorrência pronto para copiar/enviar ao síndico com base nesta conversa:
Data do registro: ${today}
Operador responsável: ${operatorName || 'Central 24h'}
Conta WhatsApp: ${sessionLabel || 'Portaria'}
Contato: ${contactName}${contactPhone ? ` (${contactPhone})` : ''}

MENSAGENS:
${convo}

Formato sugerido:
📋 REGISTRO DE OCORRÊNCIA — PORTARIA REMOTA 24H
• Data/Hora: ...
• Contato / Origem: ...
• Resumo dos Fatos: ...
• Providências Tomadas: ...
• Pendências / Acompanhamento: ...`,
      temperature: 0.2,
    });
    return { report: text.trim(), provider };
  }

  async generateShiftSummary({ openPins = [], unreadTickets = [], operatorName = '' }) {
    this.ensureFeatureReady('shiftSummary');
    const nowStr = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    const pinsBlock = openPins.length
      ? openPins
          .slice(0, 25)
          .map(
            (p, idx) =>
              `${idx + 1}. [${String(p.priority || 'normal').toUpperCase()}] ${p.contact_name} (${p.session_label || 'Geral'}): ${p.message_preview}${p.note ? ` | Obs: ${p.note}` : ''} — salvo por ${p.created_by_name}`
          )
          .join('\n')
      : 'Nenhum balão de plantão aberto.';

    const unreadBlock = unreadTickets.length
      ? unreadTickets
          .slice(0, 15)
          .map((t) => `• ${t.contact_name || t.contact_phone} (${t.session_label || t.session_name}) — ${t.unread_count} não lida(s): "${String(t.last_message_text || '').slice(0, 120)}"`)
          .join('\n')
      : 'Nenhuma conversa não lida pendente.';

    const { text, provider } = await this.runTextWithFallback({
      systemPrompt: `Você é o Copiloto da Portaria Remota 24h (Fox Protege) gerando um Boletim de Passagem de Plantão super claro e escaneável em português.`,
      userPrompt: `Monte um Boletim de Passagem de Plantão objetivo (máx 15 linhas) pronto para o próximo turno ler em 10 segundos:
Data/Hora: ${nowStr}
Gerado por: ${operatorName || 'Operador'}

BALÕES DE PLANTÃO EM ABERTO (${openPins.length}):
${pinsBlock}

CONVERSAS NÃO LIDAS AGORA (${unreadTickets.length}):
${unreadBlock}`,
      temperature: 0.2,
    });
    return { bulletin: text.trim(), provider };
  }

  async askCondoAssistant({ question, condoRules = [], activeContext = '' }) {
    this.ensureFeatureReady('ask');
    const q = String(question || '').trim();
    if (!q) throw new Error('Digite sua dúvida para consultar o Copiloto.');
    const rulesBlock = formatCondoRulesBlock(condoRules);

    const { text, provider } = await this.runTextWithFallback({
      systemPrompt: `Você é o Mentor / Consultor Interno de Operadores da Portaria Remota 24h (Fox Protege).
Responda de forma prática, curta e direta em português do Brasil.
Priorize sempre as REGRAS INTERNAS DOS CONDOMÍNIOS fornecidas abaixo. Se a regra específica de um condomínio não estiver cadastrada, avise claramente que não consta no manual cadastrado e sugira uma boa prática padrão de portaria remota.`,
      userPrompt: `${rulesBlock || 'Nenhum manual de condomínio cadastrado ainda.'}${activeContext ? `\n\nCONVERSA ABERTA NO MOMENTO:\n${activeContext}` : ''}\n\nPERGUNTA DO OPERADOR: ${q}`,
      temperature: 0.25,
    });
    return { answer: text.trim(), provider };
  }

  async analyzeTicketRadar({ contactName = 'Contato', sessionLabel = '', messages = [], condoRules = [], audioTranscript = '' }) {
    this.ensureFeatureReady('radar');
    const valid = (messages || []).filter((m) => !m.deleted);
    if (!valid.length) {
      return {
        needs_reply: false,
        urgency: 'none',
        category: 'Sem pendência',
        cat_icon: '✅',
        summary: 'Sem mensagens recentes.',
        extracted: [],
        draft_normal: '',
        draft_calm: '',
        condo_rule_matched: '',
        pin_suggestion: '',
        waiting_since: 0,
        last_msg_wa_id: '',
        provider: 'local',
      };
    }

    const latest = valid[valid.length - 1];
    if (latest.from_me) {
      return {
        needs_reply: false,
        urgency: 'none',
        category: 'Respondida',
        cat_icon: '✅',
        summary: 'Respondida pela portaria',
        extracted: [],
        draft_normal: '',
        draft_calm: '',
        condo_rule_matched: '',
        pin_suggestion: '',
        waiting_since: 0,
        last_msg_wa_id: String(latest.wa_id || ''),
        provider: 'local',
      };
    }

    // Collect the unanswered incoming burst since the last outgoing reply
    let lastOutIdx = -1;
    for (let i = valid.length - 1; i >= 0; i -= 1) {
      if (valid[i].from_me) {
        lastOutIdx = i;
        break;
      }
    }
    const burst = valid.slice(lastOutIdx + 1);
    const waitingSince = Number(burst[0]?.timestamp || latest.timestamp || Date.now());
    const lastOutMsg = lastOutIdx >= 0 ? valid[lastOutIdx] : null;
    const hasRecentPortariaReply =
      Boolean(lastOutMsg) && Date.now() - Number(lastOutMsg.timestamp || 0) < 12 * 60 * 60 * 1000;

    // Zero-cost local filter: skip AI call for pure closing/thank-you messages after portaria already replied!
    const hasMediaInBurst = burst.some(
      (m) =>
        Boolean(m.media_url) &&
        !['sticker'].includes(String(m.type || '').toLowerCase()) &&
        !/^\[(figurinha|reação|reacao)\]$/i.test(String(m.body || '').trim())
    );
    if (hasRecentPortariaReply && !hasMediaInBurst && !audioTranscript && burst.every((m) => isPureClosingText(m.body))) {
      return {
        needs_reply: false,
        urgency: 'none',
        category: 'Sem pendência',
        cat_icon: '✅',
        summary: 'Agradecimento / encerramento — sem pendência.',
        extracted: [],
        draft_normal: '',
        draft_calm: '',
        condo_rule_matched: '',
        pin_suggestion: '',
        waiting_since: 0,
        last_msg_wa_id: String(latest.wa_id || ''),
        provider: 'local',
      };
    }

    const convo = formatConversationTranscript(valid.slice(-14), contactName);
    const rulesText = formatCondoRulesBlock(condoRules);
    const wantDraft = this.config.features.radarDraft !== false;
    const audioExtra = audioTranscript ? `\nTRANSCRIÇÃO DO ÁUDIO MAIS RECENTE ENVIADO PELO CONTATO:\n"${audioTranscript}"\n` : '';

    const { text, provider } = await this.runTextWithFallback({
      systemPrompt: `Você é o Radar Inteligente de Antecipação da Portaria Remota 24h (Fox Protege).
Você analisa conversas nos bastidores para classificar urgência, identificar se há pergunta/solicitação sem resposta e preparar um rascunho de resposta para o operador humano revisar (NUNCA envia sozinho).
Retorne EXCLUSIVAMENTE um JSON válido em português do Brasil.`,
      userPrompt: `Analise esta conversa de "${contactName}" (Conta: ${sessionLabel || 'Portaria'}):
${convo}${audioExtra}${rulesText}

Retorne EXATAMENTE este JSON:
{
  "needs_reply": true ou false (false apenas se a última mensagem for puro agradecimento/ok/encerramento sem nada pendente),
  "urgency": "urgent" (portão travado, pessoa presa, emergência, reclamação grave) | "warn" (liberação de acesso/visitante/prestador/encomenda imediata) | "normal" (dúvida/cadastro/geral) | "none" (se needs_reply=false),
  "category": "Urgente" | "Acesso" | "Encomenda" | "Ocorrência" | "Cadastro" | "Dúvida" | "Sem pendência",
  "summary": "Resumo objetivo em 1 frase curta (máx 90 caracteres) do que o contato pediu/informou",
  "extracted": [{ "label": "Placa / Nome / Bloco / Apto / Condomínio / Empresa", "value": "valor exato encontrado" }],
  "condo_rule_matched": "Nome exato do condomínio do manual aplicado (ou vazio se nenhum)",
  "draft_normal": "${wantDraft ? 'Sugestão de resposta pronta, cordial e objetiva em até 3 frases curtas (vazio se needs_reply=false)' : ''}",
  "draft_calm": "${wantDraft ? 'Versão extra empática e diplomática da resposta (vazio se needs_reply=false)' : ''}",
  "pin_suggestion": "Nota curta (máx 110 chars) para o Balão de Plantão caso haja pendência futura, ou vazio"
}
Regras: não invente dados; se faltar dado para liberação (nome completo, documento ou bloco/apto), peça gentilmente no draft.`,
      temperature: 0.15,
      jsonMode: true,
    });

    const parsed = extractJsonLoose(text) || {};
    const needsReply = parsed.needs_reply !== false;
    const rawUrg = String(parsed.urgency || (needsReply ? 'normal' : 'none')).toLowerCase();
    const urgency = !needsReply ? 'none' : ['urgent', 'warn', 'normal'].includes(rawUrg) ? rawUrg : 'normal';
    const mapped = mapRadarCategory(parsed.category, urgency, needsReply);
    const cleanStr = (v, max = 900) => String(v || '').replace(/^["']|["']$/g, '').trim().slice(0, max);

    return {
      needs_reply: needsReply,
      urgency,
      category: mapped.category,
      cat_icon: mapped.cat_icon,
      summary: cleanStr(parsed.summary, 180) || (needsReply ? 'Mensagem aguardando atendimento.' : 'Sem pendência.'),
      extracted: Array.isArray(parsed.extracted)
        ? parsed.extracted
            .filter((x) => x && x.label && x.value)
            .slice(0, 8)
            .map((x) => ({ label: String(x.label).slice(0, 40), value: String(x.value).slice(0, 120) }))
        : [],
      draft_normal: wantDraft && needsReply ? cleanStr(parsed.draft_normal, 850) : '',
      draft_calm: wantDraft && needsReply ? cleanStr(parsed.draft_calm, 850) : '',
      condo_rule_matched: cleanStr(parsed.condo_rule_matched, 100),
      pin_suggestion: needsReply ? cleanStr(parsed.pin_suggestion, 200) : '',
      waiting_since: needsReply ? waitingSince : 0,
      last_msg_wa_id: String(latest.wa_id || ''),
      provider,
    };
  }
}

module.exports = {
  CopilotService,
  DEFAULT_FEATURES,
  isAllowedAiUrl,
  isPureClosingText,
};
