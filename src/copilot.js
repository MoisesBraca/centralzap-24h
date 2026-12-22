const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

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
};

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
  }

  loadConfig() {
    let saved = {};
    try {
      if (fs.existsSync(this.configFile)) {
        saved = JSON.parse(fs.readFileSync(this.configFile, 'utf8')) || {};
      }
    } catch {}
    return {
      enabled: saved.enabled !== undefined ? Boolean(saved.enabled) : true,
      primaryProvider: saved.primaryProvider === 'groq' ? 'groq' : 'gemini',
      geminiApiKey: String(saved.geminiApiKey || process.env.WPP_GEMINI_API_KEY || '').trim(),
      groqApiKey: String(saved.groqApiKey || process.env.WPP_GROQ_API_KEY || '').trim(),
      geminiModel: String(saved.geminiModel || 'gemini-2.5-flash').trim() || 'gemini-2.5-flash',
      groqModel: String(saved.groqModel || 'llama-3.3-70b-versatile').trim() || 'llama-3.3-70b-versatile',
      features: { ...DEFAULT_FEATURES, ...(saved.features || {}) },
    };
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
    if (patch.features && typeof patch.features === 'object') {
      for (const key of Object.keys(DEFAULT_FEATURES)) {
        if (patch.features[key] !== undefined) next.features[key] = Boolean(patch.features[key]);
      }
    }

    this.config = next;
    if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.configFile, JSON.stringify(this.config, null, 2), { mode: 0o600 });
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

  async callGemini({ systemPrompt, userPrompt, inlineData = null, temperature = 0.25, jsonMode = false }) {
    const base = this.getGeminiBase();
    const model = encodeURIComponent(this.config.geminiModel || 'gemini-2.5-flash');
    const url = `${base}/v1beta/models/${model}:generateContent`;
    const parts = [];
    if (inlineData) {
      parts.push({ inline_data: { mime_type: inlineData.mimeType, data: inlineData.base64 } });
    }
    parts.push({ text: userPrompt });

    const body = {
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature,
        maxOutputTokens: 1200,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    };
    const data = await httpPostRaw(url, {
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': this.config.geminiApiKey,
      },
      bodyBuffer: Buffer.from(JSON.stringify(body), 'utf8'),
    });
    const text =
      data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('\n')
        .trim() || '';
    if (!text) throw new Error('Gemini retornou resposta vazia.');
    return text;
  }

  async callGroqText({ systemPrompt, userPrompt, temperature = 0.25, jsonMode = false }) {
    const base = this.getGroqBase();
    const url = `${base}/openai/v1/chat/completions`;
    const body = {
      model: this.config.groqModel || 'llama-3.3-70b-versatile',
      temperature,
      max_tokens: 1200,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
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
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!text) throw new Error('Groq retornou resposta vazia.');
    return text;
  }

  async callGroqWhisper({ fileBuffer, filename, mimeType }) {
    const base = this.getGroqBase();
    const url = `${base}/openai/v1/audio/transcriptions`;
    const boundary = '----CentralZapBoundary' + crypto.randomBytes(8).toString('hex');
    const crlf = '\r\n';
    const chunks = [];
    const addField = (name, val) => {
      chunks.push(Buffer.from(`--${boundary}${crlf}Content-Disposition: form-data; name="${name}"${crlf}${crlf}${val}${crlf}`, 'utf8'));
    };
    addField('model', 'whisper-large-v3-turbo');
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
  }

  friendlyAiError(err) {
    const status = err?.statusCode || 0;
    const msg = String(err?.message || 'Erro ao consultar IA.');
    if (status === 429 || /quota|rate limit|resource_exhausted/i.test(msg)) {
      return 'Limite gratuito temporário atingido (custo R$ 0). Aguarde 1 minuto ou adicione o segundo provedor gratuito (Gemini + Groq) para rotação automática.';
    }
    if (status === 401 || status === 403 || /api key|invalid.*key|unauthorized/i.test(msg)) {
      return 'Chave de API inválida ou sem permissão. Confira em ✨ Copiloto → Config IA.';
    }
    return msg.slice(0, 220);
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
    return { ok: true, provider, reply: text.slice(0, 40) };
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
    if (!this.config.geminiApiKey) {
      throw new Error('A leitura de fotos usa a chave gratuita do Google Gemini AI Studio. Cadastre-a em ✨ Copiloto → Config IA.');
    }
    const cacheKey = `photo:${waId}`;
    const cached = this.db.getAiCache(cacheKey);
    if (cached?.result?.summary) {
      return { ...cached.result, provider: cached.provider, cached: true };
    }

    const fullPath = this.resolveSafeMediaPath(mediaUrl);
    const fileBuffer = fs.readFileSync(fullPath);
    const mimeType = normalizeMime(mediaMime, fullPath);

    try {
      const raw = await this.callGemini({
        systemPrompt: 'Você é um leitor auxiliar de portaria remota e retorna apenas JSON válido em português.',
        userPrompt: `Analise esta imagem enviada por "${contactName}" para a portaria remota (pode ser placa de veículo, etiqueta de encomenda, ordem de serviço ou aviso).
Retorne EXATAMENTE este JSON:
{
  "summary": "Descrição objetiva em 1 frase do que está na imagem",
  "extracted": [{ "label": "Placa / Empresa / Destinatário / Bloco / Data", "value": "texto legível" }]
}
Extraia apenas o que estiver claramente legível.`,
        inlineData: { mimeType, base64: fileBuffer.toString('base64') },
        temperature: 0.1,
        jsonMode: true,
      });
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
      this.db.setAiCache(cacheKey, 'photo', resultObj, 'gemini');
      return { ...resultObj, provider: 'gemini', cached: false };
    } catch (err) {
      throw new Error(this.friendlyAiError(err));
    }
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
}

module.exports = {
  CopilotService,
  DEFAULT_FEATURES,
  isAllowedAiUrl,
};
