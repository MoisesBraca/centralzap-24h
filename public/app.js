(() => {
  const $ = (id) => document.getElementById(id);

  const ICON_EMOJI = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>';
  const ICON_ATTACH = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';
  const ICON_MIC = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>';
  const ICON_STOP = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>';
  const ICON_SYNC = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';
  const ICON_SOUND_ON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  const ICON_SOUND_OFF = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';

  const ACCOUNT_PALETTE = ['#25d366', '#38bdf8', '#a78bfa', '#f59e0b', '#fb7185', '#2dd4bf', '#60a5fa', '#f472b6'];
  function getAccountColor(name) {
    const s = String(name || '');
    let hash = 0;
    for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
    return ACCOUNT_PALETTE[hash % ACCOUNT_PALETTE.length];
  }

  // Clean up any legacy token from localStorage (auth now uses HttpOnly SameSite=Strict cookies)
  try { localStorage.removeItem('wpp_auth_token'); } catch {}

  const state = {
    user: null,
    users: [],
    needsSetup: false,
    sessions: [],
    savedSessions: [],
    sessionConfigs: [],
    editingSession: null,
    quickReplies: [],
    autoRules: [],
    editingRuleId: null,
    chatBalloons: [],
    activeBalloonId: null,
    balloonOverlayTab: 'open',
    balloonOverlayItems: [],
    balloonOverlaySearch: '',
    editingBalloonId: null,
    balloonPendingPayload: null,
    allTickets: [],
    tickets: [],
    contacts: [],
    sessionFilter: 'all',
    chatFilter: 'all', // all | unread | direct | groups | contacts
    splitMode: localStorage.getItem('wpp_split_mode') === '1',
    splitPanes: [
      { session: '', ticketId: null, messages: [], replyTo: null, pendingPaste: null, sendingPaste: false, selecting: false, selectedWaIds: new Set(), showList: true, search: '', lastTypingAt: 0 },
      { session: '', ticketId: null, messages: [], replyTo: null, pendingPaste: null, sendingPaste: false, selecting: false, selectedWaIds: new Set(), showList: true, search: '', lastTypingAt: 0 },
    ],
    activeSplitIdx: 0,
    activeTicketId: null,
    messages: [],
    replyTo: null,
    pendingPaste: null,
    sendingPaste: false,
    selecting: false,
    selectedWaIds: new Set(),
    ctxTarget: null,
    forwardState: { sourceTicketId: null, waIds: [], selectedTargets: new Set(), selectedContacts: new Map(), sending: false },
    mediaRecorder: null,
    recordingTarget: null,
    audioChunks: [],
    evtSource: null,
    presence: {},
    botTyping: {},
    lastTypingSentAt: 0,
    prevHealth: {},
    soundOn: localStorage.getItem('wpp_sound') !== '0',
    auditLogs: [],
    auditStats: null,
    auditBadgeCount: 0,
    editingUserId: null,
    pinnedNotes: [],
    resolvedPins: [],
    pinOverlay: null, // null | { mode: 'detail', id } | { mode: 'drawer', tab: 'open'|'resolved', search: '' }
    pinDraft: null,
    pendingHighlightWaId: null,
    updateState: null,
    copilotState: null,
    condoRules: [],
    aiInlineCache: {}, // waId -> transcription/photo result for immediate re-render
    aiResultCtx: null, // { copyText, ticketId, suggestedPinNote, urgency }
    radarMap: {}, // ticketId -> ticket_radar object
    radarDraftDismissed: {}, // ticketId -> last_msg_wa_id dismissed
    radarCalmTone: {}, // ticketId -> boolean
    activeCall: null, // active/ringing WhatsApp voice call
  };

  function isAdmin() {
    return state.user?.role === 'admin';
  }

  function can(perm) {
    if (!state.user) return false;
    if (state.user.role === 'admin') return true;
    return Boolean(state.user.permissions?.[perm]);
  }

  function fmtDateTime(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
  }

  function fmtDateTimeShort(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function formatDeleteScope(scope) {
    if (scope === 'everyone') return 'para todos';
    if (scope === 'me') return 'para mim';
    if (scope === 'remote') return 'no WhatsApp';
    return '';
  }

  function updateAuditBadge() {
    const badge = $('navAuditBadge');
    if (!badge) return;
    if (!can('can_view_audit') || !state.auditBadgeCount) {
      badge.classList.add('hidden');
      badge.textContent = '0';
      return;
    }
    badge.textContent = state.auditBadgeCount > 99 ? '99+' : String(state.auditBadgeCount);
    badge.classList.remove('hidden');
  }

  function applyRoleUI() {
    const admin = isAdmin();
    document.querySelectorAll('[data-perm]').forEach((el) => {
      el.classList.toggle('hidden', !can(el.dataset.perm));
    });

    const who = $('currentUserName');
    if (who) who.textContent = state.user?.name || state.user?.email || 'Conta';

    const pill = $('currentUserRolePill');
    if (pill) {
      if (state.user) {
        pill.textContent = admin ? 'Supervisor' : 'Operador';
        pill.className = `role-pill ${admin ? 'supervisor' : 'operator'}`;
      } else {
        pill.className = 'role-pill hidden';
      }
    }

    const canReplies = can('can_manage_replies');
    const autoGrid = $('autoViewGrid');
    if (autoGrid) {
      autoGrid.classList.toggle('grid-2', canReplies);
      autoGrid.classList.toggle('grid-1', !canReplies);
    }

    const qrSub = $('qrSubtitle');
    if (qrSub) {
      qrSub.textContent = canReplies
        ? 'Crie atalhos para responder dúvidas frequentes em segundos com um clique.'
        : 'Atalhos prontos cadastrados pelo supervisor. Digite / no campo de mensagem para inserir rapidamente.';
    }

    updateAuditBadge();

    // If current view is no longer permitted, return cleanly to Conversas
    const activeView = document.querySelector('.view.active')?.id?.replace('view-', '') || 'inbox';
    if (
      (activeView === 'phones' && !can('can_manage_sessions')) ||
      (activeView === 'dashboard' && !can('can_view_dashboard')) ||
      (activeView === 'audit' && !can('can_view_audit'))
    ) {
      switchView('inbox');
    }
  }

  function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  function toast(msg, isError = false) {
    const el = $('globalToast');
    el.textContent = msg;
    el.className = 'global-toast' + (isError ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 3500);
  }

  function clearSessionAndShowLogin(message = '') {
    state.user = null;
    state.users = [];
    state.autoRules = [];
    state.auditLogs = [];
    state.auditStats = null;
    state.auditBadgeCount = 0;
    state.pinnedNotes = [];
    state.resolvedPins = [];
    state.pinOverlay = null;
    state.pinDraft = null;
    state.pendingHighlightWaId = null;
    state.copilotState = null;
    state.condoRules = [];
    state.aiInlineCache = {};
    state.aiResultCtx = null;
    state.radarMap = {};
    state.radarDraftDismissed = {};
    state.radarCalmTone = {};
    state.contacts = [];
    state.activeTicketId = null;
    state.messages = [];
    state.replyTo = null;
    state.pendingPaste = null;
    state.selecting = false;
    state.selectedWaIds.clear();
    state.splitPanes.forEach((p) => {
      p.ticketId = null;
      p.messages = [];
      p.replyTo = null;
      p.pendingPaste = null;
      p.selecting = false;
      p.selectedWaIds.clear();
    });
    if (state.evtSource) { try { state.evtSource.close(); } catch {} state.evtSource = null; }
    $('accountModal')?.classList.add('hidden');
    $('editUserModal')?.classList.add('hidden');
    $('updateModal')?.classList.add('hidden');
    $('copilotModal')?.classList.add('hidden');
    $('aiResultModal')?.classList.add('hidden');
    $('pinModal')?.classList.add('hidden');
    $('pinOverlay')?.classList.add('hidden');
    $('pinBar')?.classList.add('hidden');
    $('chatActive')?.classList.add('hidden');
    $('chatEmpty')?.classList.remove('hidden');
    if ($('messagesList')) $('messagesList').innerHTML = '';
    if ($('auditList')) $('auditList').innerHTML = '';
    if ($('auditKpiGrid')) $('auditKpiGrid').innerHTML = '';
    if ($('connectionsList')) $('connectionsList').innerHTML = '';
    if ($('autoRulesList')) $('autoRulesList').innerHTML = '';
    if ($('msgNotifyStack')) $('msgNotifyStack').innerHTML = '';
    updateAuditBadge();
    showLoginScreen(message, false);
  }

  async function api(url, method = 'GET', body = null, { auth = true } = {}) {
    const headers = {};
    const opts = { method, headers, credentials: 'same-origin' };
    if (body !== null) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && auth) {
      clearSessionAndShowLogin('Sessão expirada. Faça login novamente.');
      throw new Error(data.error || 'Não autenticado.');
    }
    if (!res.ok) throw new Error(data.error || 'Erro na operação');
    return data;
  }

  function showLoginScreen(message = '', setupMode = false) {
    state.needsSetup = Boolean(setupMode);
    $('appView')?.classList.add('hidden');
    $('loginView')?.classList.remove('hidden');

    $('setupNameWrap')?.classList.toggle('hidden', !state.needsSetup);
    $('setupConfirmWrap')?.classList.toggle('hidden', !state.needsSetup);
    $('loginMetaRow')?.classList.toggle('hidden', state.needsSetup);
    $('loginHintBox')?.classList.add('hidden');
    if ($('setupName')) $('setupName').required = state.needsSetup;
    if ($('setupConfirm')) $('setupConfirm').required = state.needsSetup;

    if ($('loginHeading')) {
      $('loginHeading').textContent = state.needsSetup ? 'Primeiro Acesso' : 'Faça seu login';
    }
    if ($('loginSubtitle')) {
      $('loginSubtitle').textContent = state.needsSetup
        ? 'Primeiro acesso: crie a conta Supervisor do sistema.'
        : 'Informe seus dados para iniciar o atendimento na CentralZap 24h.';
    }
    if ($('btnLoginLabel')) {
      $('btnLoginLabel').textContent = state.needsSetup ? 'CRIAR CONTA' : 'ENTRAR';
    } else if ($('btnLogin')) {
      $('btnLogin').textContent = state.needsSetup ? 'Criar Conta e Entrar' : 'Entrar';
    }
    if ($('loginEmail')) {
      $('loginEmail').placeholder = state.needsSetup ? 'Crie o usuário (ex.: supervisor)' : 'Digite seu usuário (ex.: supervisor)';
    }
    if ($('loginPassword')) {
      $('loginPassword').value = '';
      $('loginPassword').type = 'password';
      $('loginPassword').placeholder = state.needsSetup ? 'Crie uma senha (mín. 8 caracteres)' : 'Digite sua senha';
      $('loginPassword').autocomplete = state.needsSetup ? 'new-password' : 'current-password';
    }
    if ($('setupConfirm')) {
      $('setupConfirm').value = '';
      $('setupConfirm').type = 'password';
    }
    document.querySelectorAll('[data-toggle-pass]').forEach((b) => b.classList.remove('shown'));
    if ($('loginFoot')) {
      $('loginFoot').textContent = state.needsSetup
        ? 'Depois você poderá cadastrar operadores clicando no seu nome no topo.'
        : 'Sessão contínua 24h — só encerra ao clicar em Sair.';
    }

    // Restore remembered username only (never password)
    if (!state.needsSetup) {
      try {
        const savedLogin = localStorage.getItem('cz_remember_user') || localStorage.getItem('cz_remember_email') || '';
        if (savedLogin && $('loginEmail') && !$('loginEmail').value) {
          $('loginEmail').value = savedLogin;
        }
        if ($('loginRemember')) $('loginRemember').checked = Boolean(savedLogin);
      } catch {}
    }

    const msg = $('loginError');
    if (msg) {
      msg.textContent = message || '';
      msg.classList.toggle('hidden', !message);
    }
  }

  function showAppShell() {
    $('loginView')?.classList.add('hidden');
    $('appView')?.classList.remove('hidden');
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    const email = String($('loginEmail')?.value || '').trim();
    const password = String($('loginPassword')?.value || '');
    const err = $('loginError');
    const btn = $('btnLogin');
    const showErr = (text) => {
      if (err) {
        err.textContent = text;
        err.classList.toggle('hidden', !text);
      }
    };
    showErr('');

    if (state.needsSetup) {
      const name = String($('setupName')?.value || '').trim();
      const confirm = String($('setupConfirm')?.value || '');
      if (!name || !email || !password) return showErr('Preencha nome, usuário e senha.');
      if (password.length < 8) return showErr('A senha deve ter pelo menos 8 caracteres.');
      if (password !== confirm) return showErr('As senhas não conferem.');
      if (btn) btn.disabled = true;
      try {
        const data = await api('/api/auth/setup', 'POST', { name, username: email, password }, { auth: false });
        try {
          localStorage.removeItem('cz_remember_email');
          localStorage.setItem('cz_remember_user', data.user?.username || email);
        } catch {}
        state.user = data.user;
        state.needsSetup = false;
        if ($('loginEmail')) $('loginEmail').value = data.user?.username || email;
        if ($('loginPassword')) $('loginPassword').value = '';
        if ($('setupConfirm')) $('setupConfirm').value = '';
        showAppShell();
        await initApp(true);
      } catch (ex) {
        showErr(ex.message || 'Falha ao criar conta.');
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }

    if (!email || !password) return showErr('Informe usuário e senha.');
    if (btn) btn.disabled = true;
    try {
      const data = await api('/api/auth/login', 'POST', { username: email, password }, { auth: false });
      try {
        localStorage.removeItem('cz_remember_email');
        if ($('loginRemember')?.checked) localStorage.setItem('cz_remember_user', email);
        else localStorage.removeItem('cz_remember_user');
      } catch {}
      state.user = data.user;
      if ($('loginPassword')) $('loginPassword').value = '';
      showAppShell();
      await initApp(true);
    } catch (ex) {
      showErr(ex.message || 'Falha no login.');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function fmtTime(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  function fmtDuration(ms) {
    const sec = Math.round((ms || 0) / 1000);
    if (!sec || sec < 0) return '—';
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    const rem = sec % 60;
    if (min < 60) return rem ? `${min}m ${rem}s` : `${min}m`;
    const h = Math.floor(min / 60);
    return `${h}h ${min % 60}m`;
  }

  function renderAck(ack) {
    if (ack >= 3) return '<span class="ack-blue" title="Lida">✓✓</span>';
    if (ack === 2) return '<span title="Entregue">✓✓</span>';
    if (ack === 1) return '<span title="Enviada">✓</span>';
    return '<span title="Enviando">🕒</span>';
  }

  async function bootstrap() {
    bindLoginUi();
    try {
      const status = await api('/api/auth/status', 'GET', null, { auth: false });
      if (status?.needsSetup) {
        showLoginScreen('', true);
        return;
      }
    } catch {}

    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
      if (!res.ok) {
        showLoginScreen('', false);
        return;
      }
      const me = await res.json();
      state.user = me.user;
      showAppShell();
      await initApp(false);
    } catch {
      showLoginScreen('', false);
    }
  }

  function bindLoginUi() {
    const form = $('loginForm');
    if (form && !form._bound) {
      form._bound = true;
      form.addEventListener('submit', handleLoginSubmit);
    }
    const forgot = $('btnForgotPass');
    if (forgot && !forgot._bound) {
      forgot._bound = true;
      forgot.addEventListener('click', () => {
        $('loginHintBox')?.classList.toggle('hidden');
      });
    }
    document.querySelectorAll('[data-toggle-pass]').forEach((eyeBtn) => {
      if (eyeBtn._bound) return;
      eyeBtn._bound = true;
      eyeBtn.addEventListener('click', () => {
        const input = $(eyeBtn.dataset.togglePass);
        if (!input) return;
        const nextType = input.type === 'password' ? 'text' : 'password';
        input.type = nextType;
        eyeBtn.classList.toggle('shown', nextType === 'text');
        input.focus();
      });
    });
    const logout = $('btnLogout');
    if (logout && !logout._bound) {
      logout._bound = true;
      logout.addEventListener('click', async () => {
        cancelActiveRecording();
        stopCallAudioBridge();
        stopCallRingtone();
        try { await api('/api/auth/logout', 'POST', {}, { auth: false }); } catch {}
        clearSessionAndShowLogin('Você saiu da conta.');
      });
    }
  }

  // --- INIT ---
  async function initApp(afterLogin = false) {
    try {
      const boot = await api('/api/bootstrap');
      state.user = boot.user;
      state.users = boot.users || [];
      state.sessions = boot.sessions || [];
      state.savedSessions = boot.savedSessions || [];
      state.sessionConfigs = boot.sessionConfigs || [];
      state.quickReplies = boot.quickReplies || [];
      state.autoRules = boot.autoRules || [];
      state.chatBalloons = boot.chatBalloons || [];
      state.pinnedNotes = boot.pinnedNotes || [];
      state.updateState = boot.updateState || null;
      state.copilotState = boot.copilotState || null;
      state.condoRules = boot.condoRules || [];
      state.radarMap = {};
      (boot.radarItems || []).forEach((r) => {
        if (r && r.ticket_id) state.radarMap[Number(r.ticket_id)] = r;
      });
      state.auditBadgeCount = can('can_view_audit') ? Number(boot.auditDeletions24h || 0) : 0;
      state.activeCall = Array.isArray(boot.activeCalls) && boot.activeCalls.length ? boot.activeCalls[0] : null;

      applyRoleUI();
      renderCallWidget();
      renderPinBar();
      renderBalloonBar();
      renderUpdateUI();
      renderCopilotUI();
      renderRadarUI();
      populateSessionSelectors();
      if (can('can_manage_sessions')) renderConnections();
      if (can('can_manage_replies')) renderAutoRules();
      renderQuickReplies();
      await Promise.all([loadTickets(), loadContacts()]);
      applyInboxLayoutMode();
      connectSSE();

      // If launched via desktop notification click with ?ticket=ID, jump straight to that chat
      const initialTicketId = Number(new URLSearchParams(window.location.search).get('ticket') || 0);
      if (initialTicketId) {
        const tk = state.allTickets.find((x) => x.id === initialTicketId);
        if (tk) openTicketDirect(tk);
        try {
          window.history.replaceState({}, '', '/');
        } catch {}
      }
      if (afterLogin) toast('Acesso liberado com sucesso!');
    } catch (err) {
      if (String(err.message || '').includes('Não autenticado')) return;
      toast('Erro ao carregar dados: ' + err.message, true);
    }
  }

  // --- NAVIGATION ---
  const VIEW_TITLES = {
    inbox: 'CentralZap 24h',
    phones: 'Contas WhatsApp',
    auto: 'Respostas Rápidas',
    dashboard: 'Painel em Tempo Real',
    audit: 'Auditoria de Mensagens e Operadores',
  };

  function switchView(viewName) {
    if (viewName === 'phones' && !can('can_manage_sessions')) {
      toast('Seu perfil não tem permissão para acessar Contas WhatsApp.', true);
      return;
    }
    if (viewName === 'dashboard' && !can('can_view_dashboard')) {
      toast('Seu perfil não tem permissão para acessar o Painel.', true);
      return;
    }
    if (viewName === 'audit' && !can('can_view_audit')) {
      toast('Seu perfil não tem permissão para acessar a Auditoria.', true);
      return;
    }
    document.querySelectorAll('.rail-btn[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === viewName));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${viewName}`));
    const title = viewName === 'auto' && can('can_manage_replies') ? 'Respostas Rápidas & Automático' : VIEW_TITLES[viewName] || 'CentralZap 24h';
    $('viewTitle').textContent = title;
    if (viewName === 'dashboard' && can('can_view_dashboard')) loadMetrics();
    if (viewName === 'phones' && can('can_manage_sessions')) renderConnections();
    if (viewName === 'audit' && can('can_view_audit')) {
      state.auditBadgeCount = 0;
      updateAuditBadge();
      loadAuditLogs();
    }
  }

  document.querySelectorAll('.rail-btn[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // --- SSE REALTIME ---
  let dashRefreshTimer = null;
  function scheduleDashboardRefresh() {
    if (!$('view-dashboard')?.classList.contains('active')) return;
    if (dashRefreshTimer) return;
    dashRefreshTimer = setTimeout(() => {
      dashRefreshTimer = null;
      if ($('view-dashboard')?.classList.contains('active')) loadMetrics();
    }, 500);
  }

  function connectSSE() {
    if (state.evtSource) state.evtSource.close();
    const es = new EventSource('/api/events');
    state.evtSource = es;

    es.onopen = () => ($('sseDot').className = 'dot ok');
    es.onerror = () => {
      $('sseDot').className = 'dot warn';
      if (state.user) {
        fetch('/api/auth/me', { credentials: 'same-origin' })
          .then((r) => { if (r.status === 401) clearSessionAndShowLogin('Sessão expirada. Faça login novamente.'); })
          .catch(() => {});
      }
    };

    es.addEventListener('sessions', (e) => {
      const data = JSON.parse(e.data);
      state.sessions = data.sessions || [];
      state.savedSessions = data.savedSessions || [];
      if (data.sessionConfigs) state.sessionConfigs = data.sessionConfigs;
      for (const s of state.sessions) {
        const prev = state.prevHealth[s.name];
        if (prev && prev !== s.health && s.health === 'offline') beep('error');
        state.prevHealth[s.name] = s.health;
      }
      populateSessionSelectors();
      renderConnections();
      scheduleDashboardRefresh();
    });

    es.addEventListener('tickets-refresh', () => {
      loadTickets();
      loadContacts();
      scheduleDashboardRefresh();
    });

    es.addEventListener('alert', (e) => {
      const a = JSON.parse(e.data);
      toast(a.message, a.level === 'error');
    });

    es.addEventListener('presence', (e) => {
      const p = JSON.parse(e.data);
      applyIncomingPresence(p);
    });

    es.addEventListener('bot-typing', (e) => {
      const p = JSON.parse(e.data);
      const key = `${p.session}:${p.chat_id}`;
      if (p.active) state.botTyping[key] = true;
      else delete state.botTyping[key];
      refreshPresenceUI();
    });

    es.addEventListener('ticket-update', (e) => {
      const updated = JSON.parse(e.data);
      upsertLocalTicket(updated);
      scheduleListRender();
      scheduleDashboardRefresh();
      if (state.splitMode) {
        state.splitPanes.forEach((pane, idx) => {
          if (pane.ticketId === updated.id) updateSplitPaneHeader(idx, updated);
        });
      }
      if (state.activeTicketId === updated.id) {
        updateSingleChatHeader(updated);
      }
    });

    es.addEventListener('message', (e) => {
      const { ticket, message } = JSON.parse(e.data);
      if (!message.from_me) clearTypingForTicket(ticket);
      const isInboxActive = $('view-inbox').classList.contains('active');
      const isOpenInSplit = isInboxActive && state.splitMode && state.splitPanes.some((p) => p.ticketId === ticket.id);
      const isOpenInSingle = isInboxActive && !state.splitMode && state.activeTicketId === ticket.id;
      const shouldAlert = !message.from_me && (document.hidden || (!isOpenInSplit && !isOpenInSingle));
      if (shouldAlert) {
        beep('soft');
        notifyIncomingMessage(ticket, message);
      }
      upsertLocalTicket(ticket);
      scheduleListRender();
      scheduleDashboardRefresh();

      if (state.activeTicketId === ticket.id) {
        reconcileOrAppendMessage(state.messages, $('messagesList'), message, (waId, body) => {
          state.replyTo = { waId, body };
          renderReplyPreview();
          $('chatInput').focus();
        });
      }
      if (state.splitMode) {
        state.splitPanes.forEach((pane, idx) => {
          if (pane.ticketId === ticket.id) {
            reconcileOrAppendMessage(pane.messages, document.getElementById(`splitMsgs${idx}`), message, (waId, body) => {
              pane.replyTo = { waId, body };
              const rp = document.getElementById(`splitReply${idx}`);
              const rpt = document.getElementById(`splitReplyText${idx}`);
              if (rp && rpt) {
                rpt.textContent = pane.replyTo.body || 'Mensagem selecionada';
                rp.classList.remove('hidden');
              }
              document.getElementById(`splitInput${idx}`)?.focus();
            });
          }
        });
      }
    });

    es.addEventListener('message-media', (e) => {
      const payload = JSON.parse(e.data);
      const patchLocal = (arr) => {
        const m = arr.find((x) => x.wa_id === payload.wa_id);
        if (m) {
          m.media_url = payload.media_url;
          m.media_mime = payload.media_mime;
          m.media_filename = payload.media_filename;
        }
        return m;
      };
      const m1 = patchLocal(state.messages);
      state.splitPanes.forEach((p) => patchLocal(p.messages));
      updateMediaInDom(m1 || payload);
    });

    es.addEventListener('messages-synced', (e) => {
      const { ticket_id } = JSON.parse(e.data);
      if (state.activeTicketId === ticket_id) {
        api(`/api/tickets/${ticket_id}/messages?sync=false`)
          .then((res) => {
            if (state.activeTicketId === ticket_id && (res.messages || []).length > state.messages.length) {
              state.messages = res.messages;
              renderMessages();
            }
          })
          .catch(() => {});
      }
    });

    es.addEventListener('open-ticket', (e) => {
      const { ticketId } = JSON.parse(e.data);
      const tid = Number(ticketId || 0);
      if (!tid) return;
      const tk = state.allTickets.find((x) => x.id === tid);
      if (tk) openTicketDirect(tk);
    });

    es.addEventListener('call-event', (e) => {
      const payload = JSON.parse(e.data);
      handleCallEvent(payload);
    });

    es.addEventListener('message-reaction', (e) => {
      const { wa_id, reaction } = JSON.parse(e.data);
      const patch = (arr) => {
        const m = arr.find((x) => x.wa_id === wa_id);
        if (m) m.reaction = reaction || '';
      };
      patch(state.messages);
      state.splitPanes.forEach((p) => patch(p.messages));
      updateReactionInDom(wa_id, reaction || '');
    });

    es.addEventListener('message-deleted', (e) => {
      const { wa_id, message: serverMsg } = JSON.parse(e.data);
      const patch = (arr) => {
        const idx = arr.findIndex((x) => x.wa_id === wa_id);
        if (idx < 0) return null;
        if (can('can_view_audit') && serverMsg) {
          arr[idx] = { ...arr[idx], ...serverMsg, deleted: true };
        } else {
          arr[idx] = {
            ...arr[idx],
            deleted: true,
            body: '🚫 Mensagem apagada',
            media_url: null,
            media_mime: null,
            media_filename: null,
            quoted_body: null,
            reaction: '',
          };
        }
        return arr[idx];
      };
      const updated1 = patch(state.messages);
      let updated2 = null;
      state.splitPanes.forEach((p) => {
        const r = patch(p.messages);
        if (r) updated2 = r;
      });
      markDeletedInDom(wa_id, updated1 || updated2 || serverMsg || null);
    });

    es.addEventListener('audit-alert', (e) => {
      if (!can('can_view_audit')) return;
      const { audit } = JSON.parse(e.data);
      if (!audit) return;
      const isAuditView = $('view-audit')?.classList.contains('active');
      if (isAuditView) {
        loadAuditLogs();
      } else {
        state.auditBadgeCount = (state.auditBadgeCount || 0) + 1;
        updateAuditBadge();
      }
      beep('audit');
      showAuditAlertBalloon(audit);
    });

    es.addEventListener('balloons-updated', (e) => {
      try {
        const payload = JSON.parse(e.data);
        state.chatBalloons = Array.isArray(payload.balloons) ? payload.balloons : [];
        if (state.activeBalloonId && !state.chatBalloons.some((b) => Number(b.id) === Number(state.activeBalloonId))) {
          state.activeBalloonId = null;
          $('balloonOverlay')?.classList.add('hidden');
        }
        renderBalloonBar();
        if (state.activeBalloonId && !$('balloonOverlay')?.classList.contains('hidden')) {
          loadBalloonOverlayItems(state.activeBalloonId, state.balloonOverlayTab);
        }
      } catch {}
    });

    es.addEventListener('pin-updated', (e) => {
      const { pin } = JSON.parse(e.data || '{}');
      if (!pin?.id) return;
      applyPinEvent(pin);
    });

    es.addEventListener('pin-deleted', (e) => {
      const { id } = JSON.parse(e.data || '{}');
      if (!id) return;
      state.pinnedNotes = state.pinnedNotes.filter((x) => x.id !== Number(id));
      state.resolvedPins = state.resolvedPins.filter((x) => x.id !== Number(id));
      if (state.pinOverlay?.mode === 'detail' && state.pinOverlay.id === Number(id)) {
        closePinOverlay();
      }
      renderPinBar();
      if (state.pinOverlay) renderPinOverlay();
      refreshPinnedBubbleTags();
    });

    es.addEventListener('update-status', (e) => {
      const u = JSON.parse(e.data || '{}');
      if (!u || !u.status) return;
      const prev = state.updateState?.status;
      state.updateState = u;
      renderUpdateUI();
      if (prev !== 'available' && u.status === 'available' && u.latestVersion) {
        toast(`🚀 Nova atualização disponível: CentralZap 24h v${u.latestVersion}!`);
      } else if (prev !== 'ready' && u.status === 'ready' && u.latestVersion) {
        toast(`✅ CentralZap 24h v${u.latestVersion} pronto para instalar!`);
      }
    });

    es.addEventListener('open-update-modal', (e) => {
      const data = JSON.parse(e.data || '{}');
      openUpdateModal(Boolean(data.check));
    });

    es.addEventListener('copilot-updated', (e) => {
      const c = JSON.parse(e.data || '{}');
      if (!c) return;
      state.copilotState = c;
      renderCopilotUI();
      if (state.activeTicketId) renderMessages();
      if (state.splitMode) renderSplitPanes(false);
    });

    es.addEventListener('condo-rules-updated', (e) => {
      const data = JSON.parse(e.data || '{}');
      state.condoRules = data.condoRules || [];
      renderCondoRulesList();
    });

    es.addEventListener('radar-updated', (e) => {
      const { radar } = JSON.parse(e.data || '{}');
      if (!radar || !radar.ticket_id) return;
      const tid = Number(radar.ticket_id);
      const prev = state.radarMap[tid];
      if (prev && prev.last_msg_wa_id !== radar.last_msg_wa_id) {
        delete state.radarDraftDismissed[tid];
        delete state.radarCalmTone[tid];
      }
      state.radarMap[tid] = radar;
      renderRadarUI();
      scheduleListRender();
      if (state.activeTicketId === tid) renderSingleChatRadar();
      if (state.splitMode) {
        state.splitPanes.forEach((pane, idx) => {
          if (pane.ticketId === tid) renderSplitPane(idx);
        });
      }
    });

    es.addEventListener('ai-inline-ready', (e) => {
      const { wa_id, result } = JSON.parse(e.data || '{}');
      if (!wa_id || !result) return;
      state.aiInlineCache[wa_id] = result;
      document.querySelectorAll('[data-ai-slot]').forEach((slot) => {
        if (slot.dataset.aiSlot === wa_id) {
          slot.innerHTML = buildAiInlineCardHtml(wa_id, result);
        }
      });
      document.querySelectorAll('[data-ai-transcribe]').forEach((btn) => {
        if (btn.dataset.aiTranscribe === wa_id && result.kind === 'transcribe') {
          btn.textContent = '✅ Transcrito';
        }
      });
    });

    es.addEventListener('audit-purged', (e) => {
      const { wa_id } = JSON.parse(e.data || '{}');
      if (wa_id) {
        state.messages = state.messages.filter((m) => m.wa_id !== wa_id);
        state.splitPanes.forEach((p) => {
          p.messages = p.messages.filter((m) => m.wa_id !== wa_id);
        });
        document.querySelectorAll('[data-msg-row]').forEach((row) => {
          if (row.dataset.msgRow === wa_id) row.remove();
        });
      }
      if ($('view-audit')?.classList.contains('active')) loadAuditLogs();
    });

    es.addEventListener('permissions-updated', async (e) => {
      const data = JSON.parse(e.data || '{}');
      if (data.revoked) {
        clearSessionAndShowLogin('Seu acesso foi suspenso ou removido pelo supervisor.');
        return;
      }
      if (!data.user) return;
      const prevAudit = can('can_view_audit');
      state.user = data.user;
      applyRoleUI();
      renderQuickReplies();
      if (can('can_manage_sessions')) renderConnections();
      if (can('can_manage_replies')) {
        try {
          const r = await api('/api/auto-rules');
          state.autoRules = r.autoRules || [];
          renderAutoRules();
        } catch {}
      }
      if (prevAudit !== can('can_view_audit') && state.activeTicketId) {
        selectTicket(state.activeTicketId, false);
      }
      toast('Seus privilégios de acesso foram atualizados pelo supervisor.');
    });

    es.addEventListener('ack', (e) => {
      const { wa_id, ticket_id, ack } = JSON.parse(e.data);
      if (state.activeTicketId === ticket_id) {
        const msg = state.messages.find((m) => m.wa_id === wa_id);
        if (msg) msg.ack = ack;
      }
      state.splitPanes.forEach((pane) => {
        if (pane.ticketId === ticket_id) {
          const msg = pane.messages.find((m) => m.wa_id === wa_id);
          if (msg) msg.ack = ack;
        }
      });
      updateAckInDom(wa_id, ack);
    });
  }

  // --- SOUND & NOTIFICATIONS ---
  let audioCtx = null;
  function beep(kind = 'soft') {
    if (!state.soundOn) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const tones = kind === 'error' ? [520, 380, 520] : kind === 'audit' ? [660, 880] : [740];
      let t = audioCtx.currentTime;
      for (const f of tones) {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(t);
        o.stop(t + 0.24);
        t += 0.27;
      }
    } catch {}
  }

  function renderSoundButton() {
    const btn = $('btnSound');
    if (!btn) return;
    btn.classList.toggle('is-muted', !state.soundOn);
    btn.innerHTML = `${state.soundOn ? ICON_SOUND_ON : ICON_SOUND_OFF}<span id="soundLabel">${state.soundOn ? 'Som ligado' : 'Som mudo'}</span>`;
  }

  function syncUiFocusState() {
    if (!state.user) return;
    const focused = !document.hidden && document.hasFocus();
    fetch('/api/ui-state', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ focused }),
      keepalive: true,
    }).catch(() => {});
  }

  async function testWindowsBalloon() {
    try {
      await api('/api/test-notify', 'POST', {});
      toast('Balão do Windows disparado! Confira o canto inferior direito da tela.');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function openTicketDirect(ticket, highlightWaId = null) {
    if (!ticket) return;
    window.focus();
    switchView('inbox');
    state.pendingHighlightWaId = highlightWaId || null;
    if (state.splitMode) {
      const paneIdx = state.splitPanes.findIndex((p) => p.session === ticket.session_name);
      if (paneIdx >= 0) {
        selectSplitTicket(paneIdx, ticket.id, false);
        return;
      }
      state.splitPanes[0].session = ticket.session_name;
      selectSplitTicket(0, ticket.id, false);
      return;
    }
    state.sessionFilter = ticket.session_name;
    state.chatFilter = 'all';
    document.querySelectorAll('.filter-pill').forEach((b) => b.classList.toggle('active', b.dataset.chatFilter === 'all'));
    applyInboxLayoutMode();
    refilterTickets();
    selectTicket(ticket.id);
  }

  function flashHighlightedMessage(container) {
    if (!state.pendingHighlightWaId || !container) return;
    const targetWa = state.pendingHighlightWaId;
    const bubble = Array.from(container.querySelectorAll('[data-msg-wa]')).find((el) => el.dataset.msgWa === targetWa);
    if (!bubble) return;
    state.pendingHighlightWaId = null;
    bubble.scrollIntoView({ behavior: 'smooth', block: 'center' });
    bubble.classList.remove('pin-flash');
    void bubble.offsetWidth;
    bubble.classList.add('pin-flash');
    setTimeout(() => bubble.classList.remove('pin-flash'), 2500);
  }

  function showInAppBalloon(ticket, message) {
    const stack = $('msgNotifyStack');
    if (!stack) return;
    const senderLabel = displayContactName(ticket);
    const phoneLabel = ticket.session_label || ticket.session_name || '';
    const preview = displayBody(message.body) || '[Nova mensagem]';

    const card = document.createElement('div');
    card.className = 'wa-notify-card';
    card.innerHTML = `
      <div class="avatar">${avatarInnerHtml(ticket)}</div>
      <div class="wa-notify-body">
        <div class="wa-notify-top">
          <span class="wa-notify-name">${esc(senderLabel)}</span>
          <button class="wa-notify-close" title="Fechar">✕</button>
        </div>
        <div class="wa-notify-app">CentralZap 24h • ${esc(phoneLabel)}</div>
        <div class="wa-notify-text">${esc(preview)}</div>
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.closest('.wa-notify-close')) {
        card.remove();
        return;
      }
      card.remove();
      openTicketDirect(ticket);
    });

    stack.prepend(card);
    while (stack.children.length > 3) stack.lastElementChild.remove();
    setTimeout(() => card.remove(), 6500);
  }

  function notifyIncomingMessage(ticket, message) {
    if (!document.hidden && document.hasFocus()) {
      showInAppBalloon(ticket, message);
    }
  }

  function showAuditAlertBalloon(audit) {
    const stack = $('msgNotifyStack');
    if (!stack || !can('can_view_audit')) return;
    const scopeTxt = formatDeleteScope(audit.delete_scope);
    const title = scopeTxt ? `Mensagem apagada (${scopeTxt})` : 'Alerta de Auditoria';
    const actor = audit.actor_name || 'Operador';
    const contact = audit.contact_name || audit.contact_phone || 'Conversa';
    const sessionLbl = audit.session_label || audit.session_name || '';
    const snippet =
      audit.original_body ||
      (audit.original_media_filename ? `📎 ${audit.original_media_filename}` : audit.original_media_url ? '[Mídia anexada]' : '(sem texto)');

    const card = document.createElement('div');
    card.className = 'wa-notify-card audit-alert';
    card.innerHTML = `
      <div class="audit-notify-ico" aria-hidden="true">🛡️</div>
      <div class="wa-notify-body">
        <div class="wa-notify-top">
          <span class="wa-notify-name">${esc(title)}</span>
          <button type="button" class="wa-notify-close" title="Fechar">✕</button>
        </div>
        <div class="wa-notify-app">Por ${esc(actor)} • ${esc(contact)}${sessionLbl ? ` (${esc(sessionLbl)})` : ''}</div>
        <div class="wa-notify-text">${esc(snippet)}</div>
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.closest('.wa-notify-close')) {
        card.remove();
        return;
      }
      card.remove();
      const tk = audit.ticket_id ? state.allTickets.find((x) => x.id === Number(audit.ticket_id)) : null;
      if (tk) openTicketDirect(tk);
      else switchView('audit');
    });

    stack.prepend(card);
    while (stack.children.length > 4) stack.lastElementChild.remove();
    setTimeout(() => card.remove(), 11000);
  }

  // --- DISPLAY HELPERS ---
  function formatPhoneDisplay(ticket) {
    if (!ticket) return '';
    if (ticket.is_group || String(ticket.chat_id || '').endsWith('@g.us')) return 'Grupo WhatsApp';
    const raw = String(ticket.contact_phone || '').replace(/\D/g, '');
    const lidPart = String(ticket.chat_id || '').endsWith('@lid') ? String(ticket.chat_id).split('@')[0] : '';
    if (!raw || (lidPart && raw === lidPart)) return 'Contato WhatsApp';
    if (raw.startsWith('55') && raw.length === 13) {
      return `+55 (${raw.slice(2, 4)}) ${raw.slice(4, 9)}-${raw.slice(9)}`;
    }
    if (raw.startsWith('55') && raw.length === 12) {
      return `+55 (${raw.slice(2, 4)}) ${raw.slice(4, 8)}-${raw.slice(8)}`;
    }
    return `+${raw}`;
  }

  function displayContactName(ticket) {
    if (!ticket) return 'Contato';
    const rawName = String(ticket.contact_name || '').trim();
    const rawId = String(ticket.chat_id || '').split('@')[0];
    const rawPhone = String(ticket.contact_phone || '').replace(/\D/g, '');
    const digitsOnly = rawName.replace(/\D/g, '');
    const isPlaceholder =
      !rawName ||
      rawName.includes('@') ||
      rawName === rawId ||
      (rawPhone && digitsOnly === rawPhone) ||
      (/^\d{10,16}$/.test(rawName));
    if (isPlaceholder) {
      const formatted = formatPhoneDisplay(ticket);
      if (formatted && formatted !== 'Contato WhatsApp') return formatted;
      if (rawName && !rawName.includes('@')) return rawName;
      return 'Contato WhatsApp';
    }
    return rawName;
  }

  function avatarInnerHtml(t) {
    const label = displayContactName(t);
    const cleaned = label.replace(/^\+?\d[\d\s()-]*$/, '').trim();
    const initial = (cleaned || label || '?').charAt(0).toUpperCase();
    if (t.avatar_url) {
      return `<img src="${esc(t.avatar_url)}" alt="" data-fallback-initial="${esc(initial)}" />`;
    }
    return esc(initial);
  }

  // CSP-safe avatar fallback (replaces inline onerror blocked by script-src 'self')
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (img && img.tagName === 'IMG' && img.dataset?.fallbackInitial) {
        const parent = img.parentElement;
        if (parent) parent.textContent = img.dataset.fallbackInitial;
      }
    },
    true
  );

  function displayBody(text) {
    return text === '[call_log]' ? '📞 Chamada de voz/vídeo' : text;
  }

  const presenceTimers = new Map();

  function getPresenceKeysForEvent(p) {
    const keys = [];
    if (p.ticket_id) keys.push(`#${p.ticket_id}`);
    if (p.session && p.chat_id) keys.push(`${p.session}:${p.chat_id}`);
    if (p.session && p.raw_chat_id && p.raw_chat_id !== p.chat_id) keys.push(`${p.session}:${p.raw_chat_id}`);
    return keys;
  }

  function getPresenceKeysForTicket(ticket) {
    if (!ticket) return [];
    const keys = [];
    if (ticket.id) keys.push(`#${ticket.id}`);
    if (ticket.session_name && ticket.chat_id) keys.push(`${ticket.session_name}:${ticket.chat_id}`);
    if (!ticket.is_group && ticket.session_name && ticket.contact_phone) {
      const digits = String(ticket.contact_phone).replace(/\D/g, '');
      if (digits) keys.push(`${ticket.session_name}:${digits}@c.us`);
    }
    return keys;
  }

  function applyIncomingPresence(p) {
    const keys = getPresenceKeysForEvent(p);
    if (!keys.length) return;
    const rawS = String(p.state || '').toLowerCase().trim();
    const normState =
      rawS === 'typing' || rawS === 'composing'
        ? 'composing'
        : rawS === 'recording' || rawS === 'recording_audio' || rawS === 'ptt'
          ? 'recording'
          : rawS;
    const isActive = normState === 'composing' || normState === 'recording';
    const isOnlineOnly = !isActive && !p.isGroup && (normState === 'available' || normState === 'paused' || p.isOnline);
    const now = Date.now();
    const ttl = isActive ? 15000 : 45000;

    for (const key of keys) {
      if (presenceTimers.has(key)) {
        clearTimeout(presenceTimers.get(key));
        presenceTimers.delete(key);
      }
      if (isActive) {
        state.presence[key] = {
          state: normState,
          participantName: p.participantName || '',
          isOnline: true,
          at: now,
        };
        presenceTimers.set(
          key,
          setTimeout(() => {
            const cur = state.presence[key];
            if (cur && cur.at === now) {
              if (!p.isGroup) {
                state.presence[key] = { state: 'available', participantName: '', isOnline: true, at: Date.now() };
              } else {
                delete state.presence[key];
              }
              refreshPresenceUI();
            }
          }, ttl)
        );
      } else if (isOnlineOnly) {
        state.presence[key] = { state: 'available', participantName: '', isOnline: true, at: now };
        presenceTimers.set(
          key,
          setTimeout(() => {
            const cur = state.presence[key];
            if (cur && cur.at === now) {
              delete state.presence[key];
              refreshPresenceUI();
            }
          }, ttl)
        );
      } else {
        delete state.presence[key];
      }
    }
    refreshPresenceUI();
  }

  function clearTypingForTicket(ticket) {
    if (!ticket) return;
    let changed = false;
    for (const key of getPresenceKeysForTicket(ticket)) {
      const cur = state.presence[key];
      if (cur && (cur.state === 'composing' || cur.state === 'recording')) {
        if (presenceTimers.has(key)) {
          clearTimeout(presenceTimers.get(key));
          presenceTimers.delete(key);
        }
        if (!ticket.is_group) {
          state.presence[key] = { state: 'available', participantName: '', isOnline: true, at: Date.now() };
        } else {
          delete state.presence[key];
        }
        changed = true;
      }
    }
    if (changed) refreshPresenceUI();
  }

  function getPresenceEntry(ticket) {
    if (!ticket) return null;
    for (const key of getPresenceKeysForTicket(ticket)) {
      const p = state.presence[key];
      if (p) return p;
    }
    return null;
  }

  function presenceText(ticket) {
    if (!ticket) return '';
    const key = `${ticket.session_name}:${ticket.chat_id}`;
    if (state.botTyping[key]) return 'robô digitando…';
    const p = getPresenceEntry(ticket);
    if (!p || (p.state !== 'composing' && p.state !== 'recording')) return '';
    const who = ticket.is_group && p.participantName ? `${p.participantName} está ` : '';
    return p.state === 'recording' ? `${who}gravando áudio…` : `${who}digitando…`;
  }

  function presenceHeaderInfo(ticket) {
    const active = presenceText(ticket);
    if (active) return { text: active, kind: 'typing' };
    if (ticket && !ticket.is_group) {
      const p = getPresenceEntry(ticket);
      if (p && p.isOnline) return { text: 'online', kind: 'online' };
    }
    return { text: '', kind: '' };
  }

  function presenceListHtml(ticket) {
    const txt = presenceText(ticket);
    if (!txt) return '';
    return `<span class="typing-live"><span>${esc(txt)}</span><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span></span>`;
  }

  function syncTypingBubble(box, ticket) {
    if (!box) return;
    const existing = box.querySelector('[data-typing-bubble]');
    const txt = ticket ? presenceText(ticket) : '';
    if (!txt) {
      existing?.remove();
      return;
    }
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    let row = existing;
    if (!row) {
      row = document.createElement('div');
      row.className = 'msg-row in typing-bubble-row';
      row.dataset.typingBubble = '1';
      box.appendChild(row);
    } else if (box.lastElementChild !== row) {
      box.appendChild(row);
    }
    const isRec = txt.includes('gravando');
    row.innerHTML = `<div class="typing-bubble"><span>${isRec ? '🎙️ ' : ''}${esc(txt)}</span><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>`;
    if (nearBottom) box.scrollTop = box.scrollHeight;
  }

  let listRenderTimer = null;
  function scheduleListRender() {
    if (listRenderTimer) return;
    listRenderTimer = setTimeout(() => {
      listRenderTimer = null;
      renderPhoneTabs();
      if (!state.splitMode) renderTicketsList();
      else renderSplitListsOnly();
    }, 60);
  }

  function refreshPresenceUI() {
    const t = state.allTickets.find((x) => x.id === state.activeTicketId);
    const hdr = t ? presenceHeaderInfo(t) : { text: '', kind: '' };
    const cp = $('chatPresence');
    const csub = $('chatContactSub');
    if (cp) {
      cp.innerHTML =
        hdr.kind === 'typing'
          ? `<span>${esc(hdr.text)}</span><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>`
          : esc(hdr.text);
      cp.classList.toggle('hidden', !hdr.text);
      cp.classList.toggle('is-online', hdr.kind === 'online');
    }
    if (csub) csub.classList.toggle('hidden', Boolean(hdr.text));
    syncTypingBubble($('messagesList'), t);

    document.querySelectorAll('[data-preview-for]').forEach((el) => {
      const tid = Number(el.dataset.previewFor);
      const tk = state.allTickets.find((x) => x.id === tid);
      if (!tk) return;
      const pHtml = presenceListHtml(tk);
      const bodyTxt = displayBody(tk.last_message_text);
      el.classList.toggle('is-empty', !pHtml && !bodyTxt);
      el.innerHTML = pHtml || esc(bodyTxt || 'Clique para abrir');
    });

    if (state.splitMode) {
      state.splitPanes.forEach((pane, idx) => {
        const pt = state.allTickets.find((x) => x.id === pane.ticketId);
        const el = document.getElementById(`splitPresence${idx}`);
        const sub = document.getElementById(`splitSub${idx}`);
        const sh = pt ? presenceHeaderInfo(pt) : { text: '', kind: '' };
        if (el) {
          el.innerHTML =
            sh.kind === 'typing'
              ? `<span>${esc(sh.text)}</span><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>`
              : esc(sh.text);
          el.classList.toggle('hidden', !sh.text);
          el.classList.toggle('is-online', sh.kind === 'online');
        }
        if (sub) sub.classList.toggle('hidden', Boolean(sh.text));
        syncTypingBubble(document.getElementById(`splitMsgs${idx}`), pt);
      });
    }
  }

  function renderAlertBar() {
    const bad = state.sessions.filter((s) => s.health === 'offline' || s.health === 'reconnecting');
    const bar = $('alertBar');
    if (!bad.length) {
      bar.classList.add('hidden');
      return;
    }
    bar.innerHTML = bad
      .map(
        (s) =>
          `<span class="alert-item ${s.health}"><strong>${esc(s.label || s.name)}</strong> — ${esc(s.health_message || s.health)}</span>`
      )
      .join('');
    bar.classList.remove('hidden');
  }

  function matchesActiveFilters(t) {
    const cid = String(t.chat_id || '').toLowerCase();
    if (cid.endsWith('@newsletter') || cid.endsWith('@broadcast') || cid.endsWith('@bot')) return false;

    const selSession = state.sessionFilter || 'all';
    if (selSession !== 'all' && t.session_name !== selSession) return false;

    const isGroup = Boolean(t.is_group || cid.endsWith('@g.us'));
    if (state.chatFilter === 'unread' && !(Number(t.unread_count || 0) > 0)) return false;
    if (state.chatFilter === 'waiting' && !state.radarMap[t.id]?.needs_reply) return false;
    if (state.chatFilter === 'groups' && !isGroup) return false;
    if (state.chatFilter === 'direct' && isGroup) return false;

    const q = ($('ticketSearch')?.value || '').trim().toLowerCase();
    if (q) {
      const rSum = state.radarMap[t.id]?.summary || '';
      const hay = `${t.contact_name || ''} ${t.contact_phone || ''} ${t.last_message_text || ''} ${rSum}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function sortTickets(list) {
    if (state.chatFilter === 'waiting') {
      const urgRank = { urgent: 0, warn: 1, normal: 2, none: 3 };
      list.sort((a, b) => {
        const ra = state.radarMap[a.id];
        const rb = state.radarMap[b.id];
        const ua = urgRank[ra?.urgency] ?? 2;
        const ub = urgRank[rb?.urgency] ?? 2;
        if (ua !== ub) return ua - ub;
        return (ra?.waiting_since || a.last_message_at || 0) - (rb?.waiting_since || b.last_message_at || 0);
      });
      return;
    }
    list.sort((a, b) => (b.last_message_at || 0) - (a.last_message_at || 0));
  }

  function upsertLocalTicket(t) {
    const cid = String(t.chat_id || '').toLowerCase();
    if (cid.endsWith('@newsletter') || cid.endsWith('@broadcast') || cid.endsWith('@bot')) return;

    const aIdx = state.allTickets.findIndex((x) => x.id === t.id);
    if (aIdx >= 0) state.allTickets.splice(aIdx, 1);
    state.allTickets.unshift(t);
    sortTickets(state.allTickets);

    const idx = state.tickets.findIndex((x) => x.id === t.id);
    if (idx >= 0) state.tickets.splice(idx, 1);
    if (!matchesActiveFilters(t)) return;
    state.tickets.unshift(t);
    sortTickets(state.tickets);
  }

  function getKnownSessionNames() {
    const live = state.sessions.map((s) => s.name);
    const cfgs = state.sessionConfigs.map((c) => c.session_name);
    return Array.from(new Set([...live, ...state.savedSessions, ...cfgs])).filter(Boolean);
  }

  function getSessionInfo(name) {
    const live = state.sessions.find((s) => s.name === name);
    const cfg = state.sessionConfigs.find((c) => c.session_name === name);
    return {
      name,
      label: live?.label || cfg?.label || name,
      auto_reply_enabled: live ? Boolean(live.auto_reply_enabled) : cfg ? Boolean(cfg.auto_reply_enabled) : false,
      ignore_groups: live ? Boolean(live.ignore_groups) : cfg ? Boolean(cfg.ignore_groups) : true,
      max_auto_per_hour: live?.max_auto_per_hour ?? cfg?.max_auto_per_hour ?? 40,
      human_pause_minutes: live?.human_pause_minutes ?? cfg?.human_pause_minutes ?? 60,
      status: live?.status || 'disconnected',
      health: live?.health || (live?.status === 'connected' ? 'ok' : 'disconnected'),
      health_message: live?.health_message || '',
      hostDevice: live?.hostDevice || null,
      loading: live?.loading || null,
      error: live?.error || null,
      qr: live?.qr || null,
      qrAttempts: live?.qrAttempts || 0,
      online: live?.status === 'connected' && live?.health === 'ok',
    };
  }

  function updateGlobalUnreadBadges() {
    const totalUnreadChats = state.allTickets.filter((t) => Number(t.unread_count || 0) > 0).length;
    const unreadInActiveTab = state.allTickets.filter((t) => {
      if (state.sessionFilter !== 'all' && t.session_name !== state.sessionFilter) return false;
      return Number(t.unread_count || 0) > 0;
    }).length;

    document.title = totalUnreadChats > 0 ? `(${totalUnreadChats}) CentralZap 24h` : 'CentralZap 24h — Multi-WhatsApp';

    const navBadge = $('navUnreadBadge');
    if (navBadge) {
      navBadge.textContent = totalUnreadChats > 99 ? '99+' : String(totalUnreadChats);
      navBadge.classList.toggle('hidden', totalUnreadChats === 0);
    }

    const topBadge = $('unreadTopBadge');
    if (topBadge) {
      topBadge.textContent = `${totalUnreadChats} não lida${totalUnreadChats === 1 ? '' : 's'}`;
      topBadge.classList.toggle('hidden', totalUnreadChats === 0);
    }

    const filterCnt = $('unreadFilterCount');
    if (filterCnt) {
      filterCnt.textContent = String(unreadInActiveTab);
      filterCnt.classList.toggle('hidden', unreadInActiveTab === 0);
    }

    const contactsInTab = getFilteredContacts().length;
    const contactsCnt = $('contactsFilterCount');
    if (contactsCnt) {
      contactsCnt.textContent = contactsInTab > 999 ? '999+' : String(contactsInTab);
      contactsCnt.classList.toggle('hidden', contactsInTab === 0);
    }

    renderRadarUI();
  }

  function renderPhoneTabs() {
    const names = getKnownSessionNames();
    const totalUnreadChats = state.allTickets.filter((t) => Number(t.unread_count || 0) > 0).length;
    updateGlobalUnreadBadges();

    const tabs = names.map((name) => {
      const info = getSessionInfo(name);
      const unread = state.allTickets.filter((t) => t.session_name === name && Number(t.unread_count || 0) > 0).length;
      const active = !state.splitMode && (state.sessionFilter === name || (names.length === 1 && state.sessionFilter === 'all'));
      const dotCls = info.online ? 'ok' : info.health === 'offline' ? 'err' : '';
      return `
        <button class="phone-tab ${active ? 'active' : ''}" data-phone-tab="${esc(name)}">
          <span class="tab-dot ${dotCls}"></span>
          <span>${esc(info.label)}</span>
          ${unread > 0 ? `<span class="tab-badge">${unread}</span>` : ''}
        </button>
      `;
    });

    if (names.length > 1) {
      tabs.push(`
        <button class="phone-tab ${!state.splitMode && state.sessionFilter === 'all' ? 'active' : ''}" data-phone-tab="all">
          <span>Todas as contas</span>
          ${totalUnreadChats > 0 ? `<span class="tab-badge">${totalUnreadChats}</span>` : ''}
        </button>
      `);
    }

    $('phoneTabs').innerHTML = tabs.join('');
    $('phoneTabs').querySelectorAll('[data-phone-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.phoneTab;
        state.sessionFilter = target;
        state.splitMode = false;
        localStorage.setItem('wpp_split_mode', '0');

        const active = state.allTickets.find((t) => t.id === state.activeTicketId);
        if (active && target !== 'all' && active.session_name !== target) {
          state.activeTicketId = null;
          $('chatActive').classList.add('hidden');
          $('chatEmpty').classList.remove('hidden');
        }
        applyInboxLayoutMode();
        refilterTickets();
      });
    });

    if (names.length) {
      if (!state.splitPanes[0].session || !names.includes(state.splitPanes[0].session)) {
        state.splitPanes[0].session = names[0];
      }
      if (!state.splitPanes[1].session || !names.includes(state.splitPanes[1].session)) {
        state.splitPanes[1].session = names[1] || names[0];
      }
    }

    const splitBtn = $('btnSplitToggle');
    splitBtn.classList.toggle('active', state.splitMode);
    splitBtn.querySelector('span').textContent = state.splitMode ? 'Lado a Lado: ATIVO' : 'Ver os 2 Lado a Lado';
  }

  function applyInboxLayoutMode() {
    $('singleInboxWrap').classList.toggle('hidden', state.splitMode);
    $('splitInboxWrap').classList.toggle('hidden', !state.splitMode);
    renderPhoneTabs();
    if (state.splitMode) renderSplitPanes(true);
  }

  function refilterTickets() {
    state.tickets = state.allTickets.filter(matchesActiveFilters);
    sortTickets(state.tickets);
    updateGlobalUnreadBadges();
    renderTicketsList();
  }

  // --- SELECTORS ---
  function populateSessionSelectors() {
    const connected = state.sessions.filter((s) => s.status === 'connected' && s.health === 'ok');
    const badge = $('onlineSessionsBadge');
    const txt = $('onlineSessionsText');
    if (txt) txt.textContent = `${connected.length} conta${connected.length === 1 ? '' : 's'} online`;
    if (badge) badge.className = 'status-chip ' + (connected.length ? 'ok' : 'warn');

    const allKnown = getKnownSessionNames();
    const phonesBadge = $('phonesCountBadge');
    if (phonesBadge) phonesBadge.textContent = `${allKnown.length} conta${allKnown.length === 1 ? '' : 's'}`;

    if ($('ruleSession')) {
      $('ruleSession').innerHTML =
        '<option value="*">Todas as contas</option>' +
        allKnown.map((n) => `<option value="${esc(n)}">Apenas: ${esc(getSessionInfo(n).label)}</option>`).join('');
    }

    if ($('ncSession')) {
      $('ncSession').innerHTML = connected.length
        ? connected.map((s) => `<option value="${esc(s.name)}">${esc(s.label || s.name)}</option>`).join('')
        : '<option value="">Nenhuma conta conectada</option>';
    }

    renderPhoneTabs();
    if (state.splitMode) {
      state.splitPanes.forEach((pane, idx) => {
        const dot = document.getElementById(`splitDot${idx}`);
        if (dot) dot.className = 'dot ' + (getSessionInfo(pane.session).online ? 'ok' : 'warn');
      });
    }
    renderAlertBar();
  }

  // --- CONVERSATIONS & SYNCED CONTACTS ---
  async function loadContacts() {
    try {
      const data = await api('/api/contacts?session=all&limit=2000');
      state.contacts = data.contacts || [];
      updateGlobalUnreadBadges();
      if (state.chatFilter === 'contacts' || ($('ticketSearch')?.value || '').trim()) {
        renderTicketsList();
      }
      if (!$('newChatModal')?.classList.contains('hidden')) {
        renderNewChatContacts();
      }
    } catch {}
  }

  function formatRawPhone(digits) {
    const raw = String(digits || '').replace(/\D/g, '');
    if (!raw) return 'Contato WhatsApp';
    if (raw.startsWith('55') && raw.length === 13) {
      return `+55 (${raw.slice(2, 4)}) ${raw.slice(4, 9)}-${raw.slice(9)}`;
    }
    if (raw.startsWith('55') && raw.length === 12) {
      return `+55 (${raw.slice(2, 4)}) ${raw.slice(4, 8)}-${raw.slice(8)}`;
    }
    return `+${raw}`;
  }

  function getFilteredContacts(queryOverride = null) {
    const selSession = state.sessionFilter || 'all';
    const q = (queryOverride !== null ? queryOverride : $('ticketSearch')?.value || '').trim().toLowerCase();
    return state.contacts.filter((c) => {
      if (selSession !== 'all' && c.session_name !== selSession) return false;
      if (q) {
        const hay = `${c.name || ''} ${c.phone || ''} ${c.chat_id || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  async function openSyncedContact(contact) {
    if (!contact?.session_name || !contact?.chat_id) return;
    try {
      const res = await api('/api/contacts/open', 'POST', {
        sessionName: contact.session_name,
        chatId: contact.chat_id,
        name: contact.name || '',
        phone: contact.phone || '',
      });
      if (res?.ticket) {
        upsertLocalTicket(res.ticket);
        state.chatFilter = 'all';
        document.querySelectorAll('.filter-pill').forEach((b) => b.classList.toggle('active', b.dataset.chatFilter === 'all'));
        refilterTickets();
        selectTicket(res.ticket.id);
      }
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function loadTickets() {
    const data = await api('/api/tickets?status=all&session=all');
    state.allTickets = data.tickets || [];
    sortTickets(state.allTickets);
    renderPhoneTabs();
    refilterTickets();
    if (state.splitMode) renderSplitPanes(false);
  }

  function renderContactsRowsHtml(contacts, showAccountBadge) {
    return contacts
      .slice(0, 300)
      .map((c) => {
        const label = c.name || formatRawPhone(c.phone);
        const phoneStr = c.phone ? formatRawPhone(c.phone) : 'Contato WhatsApp';
        const accColor = getAccountColor(c.session_name);
        const accLabel = c.session_label || c.session_name;
        const initial = String(label || '?').replace(/^\+?\d[\d\s()-]*$/, '').trim().charAt(0).toUpperCase() || '?';
        const key = `${c.session_name}|${c.chat_id}`;
        return `
          <div class="ticket-item" data-open-contact="${esc(key)}">
            <div class="avatar">${esc(initial)}</div>
            <div class="ticket-body">
              <div class="ticket-top">
                <span class="ticket-name">${esc(label)}</span>
                ${c.is_my_contact ? '<span class="ticket-time">Agenda</span>' : ''}
              </div>
              <div class="ticket-subrow">
                <div class="ticket-preview">${esc(phoneStr)}</div>
                <span class="ticket-right-meta">
                  ${showAccountBadge ? `<span class="account-pill" title="Conta: ${esc(accLabel)}"><i style="background:${accColor}"></i>${esc(accLabel)}</span>` : ''}
                </span>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderTicketsList() {
    const multiAccounts = getKnownSessionNames().length > 1;
    const showAccountBadge = state.sessionFilter === 'all' && multiAccounts;

    if (state.chatFilter === 'contacts') {
      const contacts = getFilteredContacts();
      if (!contacts.length) {
        $('ticketsList').innerHTML =
          '<div class="empty-hint">Nenhum contato sincronizado neste filtro. Conecte ou clique em <strong>Sincronizar Tudo</strong> na aba Contas.</div>';
        return;
      }
      $('ticketsList').innerHTML = renderContactsRowsHtml(contacts, showAccountBadge);
      $('ticketsList').querySelectorAll('[data-open-contact]').forEach((el) => {
        el.addEventListener('click', () => {
          const [sn, cid] = el.dataset.openContact.split('|');
          const ct = state.contacts.find((x) => x.session_name === sn && x.chat_id === cid);
          if (ct) openSyncedContact(ct);
        });
      });
      return;
    }

    const q = ($('ticketSearch')?.value || '').trim();
    let matchingExtraContacts = [];
    if (q && (state.chatFilter === 'all' || state.chatFilter === 'direct')) {
      const shownChatKeys = new Set(state.tickets.map((t) => `${t.session_name}|${t.chat_id}`));
      const shownPhones = new Set(state.tickets.filter((t) => t.contact_phone).map((t) => `${t.session_name}|${t.contact_phone}`));
      matchingExtraContacts = getFilteredContacts(q).filter(
        (c) => !shownChatKeys.has(`${c.session_name}|${c.chat_id}`) && (!c.phone || !shownPhones.has(`${c.session_name}|${c.phone}`))
      );
    }

    if (!state.tickets.length && !matchingExtraContacts.length) {
      const msg =
        state.chatFilter === 'groups'
          ? can('can_manage_sessions')
            ? 'Nenhum grupo visível. Ative <strong>Grupos: visíveis</strong> na aba <strong>Contas</strong> se quiser exibir grupos.'
            : 'Nenhum grupo visível no momento.'
          : state.chatFilter === 'waiting'
            ? '✅ Nenhuma pergunta aguardando resposta no Radar IA! Use <strong>⚡ Copiloto → Varrer Pendentes</strong> se quiser analisar conversas antigas.'
          : state.chatFilter === 'unread'
            ? 'Tudo lido! Nenhuma conversa pendente neste filtro.'
            : 'Nenhuma conversa disponível neste filtro.';
      $('ticketsList').innerHTML = `<div class="empty-hint">${msg}</div>`;
      return;
    }

    const ticketsHtml = state.tickets
      .map((t) => {
        const hasUnread = Number(t.unread_count || 0) > 0;
        const accColor = getAccountColor(t.session_name);
        const accLabel = t.session_label || t.session_name;
        const pHtml = presenceListHtml(t);
        const bodyTxt = displayBody(t.last_message_text);
        const radarCls = getTicketRadarClass(t);
        const radarRowHtml = buildTicketRadarRowHtml(t);
        const botRowHtml = isWaitingAfterBot(t)
          ? '<div class="ticket-bot-row"><span class="bot-replied-pill" title="O robô respondeu automaticamente — aguardando atendimento humano">🤖 Robô respondeu</span></div>'
          : '';
        return `
          <div class="ticket-item ${radarCls} ${t.id === state.activeTicketId ? 'active' : ''}" data-ticket="${t.id}">
            <div class="avatar">${avatarInnerHtml(t)}</div>
            <div class="ticket-body">
              <div class="ticket-top">
                <span class="ticket-name">${esc(displayContactName(t))}</span>
                <span class="ticket-time ${hasUnread ? 'unread' : ''}">${fmtTime(t.last_message_at)}</span>
              </div>
              <div class="ticket-subrow">
                <div class="ticket-preview ${!pHtml && !bodyTxt ? 'is-empty' : ''}" data-preview-for="${t.id}">${pHtml || esc(bodyTxt || 'Clique para abrir')}</div>
                <span class="ticket-right-meta">
                  ${showAccountBadge ? `<span class="account-pill" title="Conta: ${esc(accLabel)}"><i style="background:${accColor}"></i>${esc(accLabel)}</span>` : ''}
                  ${hasUnread ? `<span class="unread-badge">${t.unread_count}</span>` : ''}
                </span>
              </div>
              ${botRowHtml}
              ${radarRowHtml}
            </div>
          </div>
        `;
      })
      .join('');

    const extraContactsHtml = matchingExtraContacts.length
      ? `<div class="list-section-divider">Contatos do WhatsApp (${matchingExtraContacts.length})</div>${renderContactsRowsHtml(matchingExtraContacts, showAccountBadge)}`
      : '';

    $('ticketsList').innerHTML = ticketsHtml + extraContactsHtml;

    $('ticketsList').querySelectorAll('[data-ticket]').forEach((el) => {
      el.addEventListener('click', () => selectTicket(Number(el.dataset.ticket)));
    });
    $('ticketsList').querySelectorAll('[data-open-contact]').forEach((el) => {
      el.addEventListener('click', () => {
        const [sn, cid] = el.dataset.openContact.split('|');
        const ct = state.contacts.find((x) => x.session_name === sn && x.chat_id === cid);
        if (ct) openSyncedContact(ct);
      });
    });
  }

  function updateSingleChatHeader(ticket) {
    const accColor = getAccountColor(ticket.session_name);
    const accLabel = ticket.session_label || ticket.session_name;
    const name = displayContactName(ticket);
    const phone = formatPhoneDisplay(ticket);
    $('chatAvatar').innerHTML = avatarInnerHtml(ticket);
    $('chatContactName').textContent = name;
    $('chatAccountTag').innerHTML = `<i style="background:${accColor}"></i>${esc(accLabel)}`;
    const botTag = $('chatBotTag');
    if (botTag) botTag.classList.toggle('hidden', !isWaitingAfterBot(ticket));
    $('chatContactSub').textContent = phone === name ? 'WhatsApp' : phone;
    const callBtn = $('btnCallContact');
    if (callBtn) {
      const canCall = !ticket.is_group && Boolean(getSessionInfo(ticket.session_name).online);
      callBtn.classList.toggle('hidden', !canCall);
    }
  }

  async function selectTicket(ticketId, forceSync = false) {
    state.activeTicketId = ticketId;
    state.replyTo = null;
    state.pendingPaste = null;
    state.selecting = false;
    state.selectedWaIds.clear();
    closeMsgContextMenu();
    renderReplyPreview();
    renderSinglePastePreview();
    renderSingleSelectBar();
    renderTicketsList();

    const ticket = state.allTickets.find((t) => t.id === ticketId);
    if (!ticket) return;

    $('chatEmpty').classList.add('hidden');
    $('chatActive').classList.remove('hidden');
    updateSingleChatHeader(ticket);
    renderSingleChatRadar();
    refreshPresenceUI();

    try {
      const msgsRes = await api(`/api/tickets/${ticketId}/messages?sync=${forceSync ? 'true' : 'false'}`);
      if (msgsRes.aiCache && typeof msgsRes.aiCache === 'object') {
        Object.assign(state.aiInlineCache, msgsRes.aiCache);
      }
      state.messages = msgsRes.messages || [];
      renderMessages();
    } catch (err) {
      toast(err.message, true);
    }
  }

  function buildMediaHtml(m) {
    if (!m.media_url) return '';
    const mime = m.media_mime || '';
    if (mime.startsWith('image/') || m.type === 'image' || m.type === 'sticker') {
      const caption = m.body && !['[Imagem]', '[Figurinha]'].includes(m.body) ? displayBody(m.body) : '';
      const sender = m.from_me ? (m.sent_by_user_name || 'Você') : (m.sender_name || '');
      const timeLabel = m.timestamp ? fmtDateTimeShort(m.timestamp) : '';
      return `<div class="msg-media"><button type="button" class="msg-img-btn" data-lb-url="${esc(m.media_url)}" data-lb-wa="${esc(m.wa_id || '')}" data-lb-caption="${esc(caption)}" data-lb-sender="${esc(sender)}" data-lb-time="${esc(timeLabel)}" data-lb-filename="${esc(m.media_filename || '')}" aria-label="Abrir imagem"><img src="${esc(m.media_url)}" alt="imagem" loading="lazy" /></button></div>`;
    }
    if (mime.startsWith('audio/') || m.type === 'ptt' || m.type === 'audio') {
      return `<div class="msg-media"><audio controls src="${esc(m.media_url)}"></audio></div>`;
    }
    if (mime.startsWith('video/') || m.type === 'video') {
      return `<div class="msg-media"><video controls src="${esc(m.media_url)}"></video></div>`;
    }
    return `<div class="msg-media"><a class="msg-doc" href="${esc(m.media_url)}" target="_blank" download="${esc(m.media_filename || 'arquivo')}">📄 ${esc(m.media_filename || 'Baixar arquivo')}</a></div>`;
  }

  const ICON_CHEVRON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

  function getQuoteLabel(m) {
    if (!m) return 'Mensagem';
    if (m.body && m.body.trim()) return displayBody(m.body).slice(0, 95);
    if (m.type === 'ptt' || m.type === 'audio' || String(m.media_mime || '').startsWith('audio/')) return '🎤 Áudio';
    if (m.type === 'image' || String(m.media_mime || '').startsWith('image/')) return '📷 Foto';
    if (m.type === 'video' || String(m.media_mime || '').startsWith('video/')) return '🎥 Vídeo';
    if (m.type === 'sticker') return 'Figurinha';
    if (m.media_filename) return `📄 ${m.media_filename}`;
    return 'Mensagem';
  }

  const BOT_SENDER_NAME = 'Robô Automático';

  function isBotMessage(m) {
    return Boolean(m?.from_me && m?.sent_by_user_name === BOT_SENDER_NAME);
  }

  function isWaitingAfterBot(t) {
    const autoAt = Number(t?.last_auto_reply_at || 0);
    const humanAt = Number(t?.last_human_reply_at || 0);
    return autoAt > 0 && autoAt > humanAt;
  }

  function buildSingleMessageHtml(m, selectedSet = null) {
    const isDeleted = Boolean(m.deleted);
    const canAudit = can('can_view_audit');
    const showAudit = isDeleted && canAudit;
    const isTmp = String(m.wa_id || '').startsWith('tmp-');
    const isSelected = Boolean(selectedSet && selectedSet.has(m.wa_id));
    const mediaHtml = isDeleted && !showAudit ? '' : buildMediaHtml(m);
    const quotedHtml = (!isDeleted || showAudit) && m.quoted_body ? `<div class="msg-quoted">${esc(m.quoted_body)}</div>` : '';
    const hideGenericBody = (!isDeleted || showAudit) && m.media_url && ['[Imagem]', '[Áudio]', '[Vídeo]', '[Figurinha]'].includes(m.body);
    const hasReaction = !isDeleted && Boolean(m.reaction);
    const isBotMsg = isBotMessage(m);
    const opTag = isBotMsg
      ? `<span class="msg-bot-tag" title="Resposta automática enviada pelo robô">🤖 Respondido pelo Robô</span>`
      : canAudit && m.from_me && m.sent_by_user_name
        ? `<span class="msg-op-tag" title="Enviada por ${esc(m.sent_by_user_name)}">👤 ${esc(m.sent_by_user_name)}</span>`
        : '';
    const openPin =
      !isDeleted && m.wa_id
        ? state.pinnedNotes.find(
            (p) =>
              p.status === 'open' &&
              (p.wa_id === m.wa_id || (Array.isArray(p.linked_tickets) && p.linked_tickets.some((lt) => lt.wa_id === m.wa_id)))
          )
        : null;
    const pinTag = openPin
      ? `<span class="msg-pin-tag" data-open-pin-id="${openPin.id}" title="Mensagem salva no topo por ${esc(openPin.created_by_name)}">📌 Salva no topo</span>`
      : '';
    const cop = state.copilotState;
    const isAudioMsg =
      !isDeleted &&
      !isTmp &&
      Boolean(m.media_url) &&
      (String(m.media_mime || '').startsWith('audio/') || m.type === 'ptt' || m.type === 'audio');
    const isPhotoMsg =
      !isDeleted &&
      !isTmp &&
      Boolean(m.media_url) &&
      (String(m.media_mime || '').startsWith('image/') || m.type === 'image');
    const showTranscribeBtn = Boolean(isAudioMsg && cop?.ready && cop?.features?.transcribe);
    const showPhotoBtn = Boolean(isPhotoMsg && cop?.ready && cop?.features?.readPhoto);
    const cachedAi = m.wa_id ? state.aiInlineCache[m.wa_id] : null;
    const aiInlineHtml =
      showTranscribeBtn || showPhotoBtn || cachedAi
        ? `<div class="ai-inline-bar">
            ${showTranscribeBtn ? `<button type="button" class="ai-inline-btn" data-ai-transcribe="${esc(m.wa_id)}">${cachedAi?.kind === 'transcribe' ? '✅ Transcrito' : '✨ Transcrever Áudio'}</button>` : ''}
            ${showPhotoBtn ? `<button type="button" class="ai-inline-btn" data-ai-photo="${esc(m.wa_id)}">${cachedAi?.kind === 'photo' ? '✅ Foto lida' : '✨ Ler Foto'}</button>` : ''}
          </div>
          <div class="ai-inline-slot" data-ai-slot="${esc(m.wa_id)}">${cachedAi ? buildAiInlineCardHtml(m.wa_id, cachedAi) : ''}</div>`
        : '';

    if (showAudit) {
      const scopeTxt = formatDeleteScope(m.deleted_scope);
      const actorTxt = m.deleted_by_user_name || 'Sistema';
      const delWhen = m.deleted_at ? ` • ${fmtDateTimeShort(m.deleted_at)}` : '';
      return `
        <div class="msg-row ${m.from_me ? 'out' : 'in'}" data-msg-row="${esc(m.wa_id)}">
          <span class="msg-check"></span>
          <div class="msg-bubble ${m.from_me ? 'out' : 'in'} is-deleted-audit ${isBotMsg ? 'is-bot-msg' : ''}" data-msg-wa="${esc(m.wa_id)}">
            <div class="msg-audit-banner">
              <span>🛡️</span>
              <span><strong>Apagada${scopeTxt ? ` (${esc(scopeTxt)})` : ''}</strong> por <strong>${esc(actorTxt)}</strong>${esc(delWhen)}</span>
            </div>
            <div class="msg-audit-original">
              <div class="msg-audit-orig-label">Conteúdo original preservado</div>
              ${!m.from_me && m.sender_name ? `<div class="msg-sender">${esc(m.sender_name)}</div>` : ''}
              ${quotedHtml}
              <div class="msg-media-slot" data-media-for="${esc(m.wa_id)}">${mediaHtml}</div>
              ${hideGenericBody ? '' : `<div class="msg-text">${esc(displayBody(m.body) || '(sem texto)')}</div>`}
            </div>
            <div class="msg-foot">
              ${opTag}
              <span>${fmtTime(m.timestamp)}</span>
              ${m.from_me ? `<span class="ack-slot" data-ack-for="${esc(m.wa_id)}">${renderAck(m.ack)}</span>` : ''}
            </div>
            <div class="msg-reaction-slot" data-reaction-for="${esc(m.wa_id)}"></div>
          </div>
        </div>
      `;
    }

    return `
      <div class="msg-row ${m.from_me ? 'out' : 'in'} ${isSelected ? 'is-selected' : ''}" data-msg-row="${esc(m.wa_id)}">
        <span class="msg-check" title="Selecionar mensagem">${isSelected ? '✓' : ''}</span>
        <div class="msg-bubble ${m.from_me ? 'out' : 'in'} ${isDeleted ? 'is-deleted' : ''} ${hasReaction ? 'has-reaction' : ''} ${isBotMsg ? 'is-bot-msg' : ''}" data-msg-wa="${esc(m.wa_id)}">
          ${!isDeleted && !isTmp ? `<button type="button" class="msg-menu-trigger" data-msg-menu="${esc(m.wa_id)}" title="Opções da mensagem (Responder, Encaminhar, Reagir...)">${ICON_CHEVRON}</button>` : ''}
          ${!m.from_me && m.sender_name ? `<div class="msg-sender">${esc(m.sender_name)}</div>` : ''}
          ${quotedHtml}
          <div class="msg-media-slot" data-media-for="${esc(m.wa_id)}">${mediaHtml}</div>
          ${hideGenericBody ? '' : `<div class="msg-text">${esc(isDeleted ? '🚫 Mensagem apagada' : displayBody(m.body))}</div>`}
          ${aiInlineHtml}
          <div class="msg-foot">
            ${pinTag}
            ${opTag}
            <span>${fmtTime(m.timestamp)}</span>
            ${m.from_me ? `<span class="ack-slot" data-ack-for="${esc(m.wa_id)}">${renderAck(m.ack)}</span>` : ''}
          </div>
          <div class="msg-reaction-slot" data-reaction-for="${esc(m.wa_id)}">${hasReaction ? `<span class="msg-reaction-chip" data-clear-react="${esc(m.wa_id)}" title="Clique para remover reação">${esc(m.reaction)}</span>` : ''}</div>
        </div>
      </div>
    `;
  }

  function buildMessagesHtml(messages, selectedSet = null) {
    if (!messages.length) {
      return '<div class="empty-hint">Nenhuma mensagem carregada. Clique no botão de sincronizar acima.</div>';
    }
    return messages.map((m) => buildSingleMessageHtml(m, selectedSet)).join('');
  }

  function updateAckInDom(waId, ack) {
    document.querySelectorAll('[data-ack-for]').forEach((el) => {
      if (el.dataset.ackFor === waId) el.innerHTML = renderAck(ack);
    });
  }

  function updateReactionInDom(waId, reaction) {
    document.querySelectorAll('[data-reaction-for]').forEach((slot) => {
      if (slot.dataset.reactionFor !== waId) return;
      const bubble = slot.closest('.msg-bubble');
      if (reaction) {
        slot.innerHTML = `<span class="msg-reaction-chip" data-clear-react="${esc(waId)}" title="Clique para remover reação">${esc(reaction)}</span>`;
        bubble?.classList.add('has-reaction');
      } else {
        slot.innerHTML = '';
        bubble?.classList.remove('has-reaction');
      }
    });
  }

  function markDeletedInDom(waId, deletedMsg = null) {
    document.querySelectorAll('[data-msg-wa]').forEach((bubble) => {
      if (bubble.dataset.msgWa !== waId) return;
      if (can('can_view_audit') && deletedMsg) {
        const row = bubble.closest('.msg-row');
        if (row) {
          const wrap = document.createElement('div');
          wrap.innerHTML = buildSingleMessageHtml({ ...deletedMsg, deleted: true }).trim();
          const nextRow = wrap.firstElementChild;
          if (nextRow) {
            row.replaceWith(nextRow);
            return;
          }
        }
      }
      bubble.classList.add('is-deleted');
      bubble.classList.remove('has-reaction');
      bubble.querySelector('.msg-menu-trigger')?.remove();
      bubble.querySelector('.msg-quoted')?.remove();
      const mediaSlot = bubble.querySelector('.msg-media-slot');
      if (mediaSlot) mediaSlot.innerHTML = '';
      const reactSlot = bubble.querySelector('.msg-reaction-slot');
      if (reactSlot) reactSlot.innerHTML = '';
      let txt = bubble.querySelector('.msg-text');
      if (!txt) {
        txt = document.createElement('div');
        txt.className = 'msg-text';
        bubble.insertBefore(txt, bubble.querySelector('.msg-foot'));
      }
      txt.textContent = '🚫 Mensagem apagada';
    });
  }

  function ensureBubbleMenuTrigger(bubble, realWaId) {
    if (!bubble || !realWaId || String(realWaId).startsWith('tmp-') || bubble.classList.contains('is-deleted')) return;
    let btn = bubble.querySelector('.msg-menu-trigger');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'msg-menu-trigger';
      btn.title = 'Opções da mensagem (Responder, Encaminhar, Reagir...)';
      btn.innerHTML = ICON_CHEVRON;
      bubble.prepend(btn);
    }
    btn.dataset.msgMenu = realWaId;
  }

  function updateMediaInDom(msg) {
    if (!msg?.wa_id || !msg?.media_url) return;
    const html = buildMediaHtml(msg);
    document.querySelectorAll('[data-media-for]').forEach((slot) => {
      if (slot.dataset.mediaFor !== msg.wa_id) return;
      slot.innerHTML = html;
      const bubble = slot.closest('.msg-bubble');
      const txt = bubble?.querySelector('.msg-text');
      if (txt && ['[Imagem]', '[Áudio]', '[Vídeo]', '[Figurinha]'].includes(txt.textContent.trim())) {
        txt.remove();
      }
    });
  }

  function removeTempBubble(arr, box, tmpWaId) {
    const idx = arr.findIndex((m) => m.wa_id === tmpWaId);
    if (idx >= 0) arr.splice(idx, 1);
    if (box) {
      const el = Array.from(box.querySelectorAll('[data-msg-wa]')).find((x) => x.dataset.msgWa === tmpWaId);
      if (el) (el.closest('.msg-row') || el).remove();
    }
  }

  function promoteTempBubble(arr, box, tmpWaId, realWaId, ack = 1) {
    if (!realWaId) return;
    if (arr.some((m) => m.wa_id === realWaId)) {
      removeTempBubble(arr, box, tmpWaId);
      return;
    }
    const idx = arr.findIndex((m) => m.wa_id === tmpWaId);
    if (idx >= 0) {
      arr[idx].wa_id = realWaId;
      if ((arr[idx].ack || 0) < ack) arr[idx].ack = ack;
    }
    if (box) {
      const el = Array.from(box.querySelectorAll('[data-msg-wa]')).find((x) => x.dataset.msgWa === tmpWaId);
      if (el) {
        el.dataset.msgWa = realWaId;
        const row = el.closest('.msg-row');
        if (row) row.dataset.msgRow = realWaId;
        const ackSlot = el.querySelector('[data-ack-for]');
        if (ackSlot) {
          ackSlot.dataset.ackFor = realWaId;
          ackSlot.innerHTML = renderAck(ack);
        }
        const reactSlot = el.querySelector('[data-reaction-for]');
        if (reactSlot) reactSlot.dataset.reactionFor = realWaId;
        const mediaSlot = el.querySelector('[data-media-for]');
        if (mediaSlot) mediaSlot.dataset.mediaFor = realWaId;
        ensureBubbleMenuTrigger(el, realWaId);
      }
    }
  }

  function reconcileOrAppendMessage(arr, box, msg) {
    if (arr.some((m) => m.wa_id === msg.wa_id)) return;
    if (msg.from_me) {
      const targetBody = String(msg.body || '').trim();
      const tmpIdx = arr.findIndex(
        (m) =>
          String(m.wa_id).startsWith('tmp-') &&
          String(m.body || '').trim() === targetBody &&
          Date.now() - (m._localAt || 0) < 60000
      );
      if (tmpIdx >= 0) {
        const oldTmpId = arr[tmpIdx].wa_id;
        arr[tmpIdx] = msg;
        if (box) {
          const oldEl = Array.from(box.querySelectorAll('[data-msg-wa]')).find((el) => el.dataset.msgWa === oldTmpId);
          if (oldEl) {
            oldEl.dataset.msgWa = msg.wa_id;
            const row = oldEl.closest('.msg-row');
            if (row) row.dataset.msgRow = msg.wa_id;
            const ackSlot = oldEl.querySelector('[data-ack-for]');
            if (ackSlot) {
              ackSlot.dataset.ackFor = msg.wa_id;
              ackSlot.innerHTML = renderAck(msg.ack);
            }
            const reactSlot = oldEl.querySelector('[data-reaction-for]');
            if (reactSlot) reactSlot.dataset.reactionFor = msg.wa_id;
            const mediaSlot = oldEl.querySelector('[data-media-for]');
            if (mediaSlot) mediaSlot.dataset.mediaFor = msg.wa_id;
            if (isBotMessage(msg)) {
              oldEl.classList.add('is-bot-msg');
              if (!oldEl.querySelector('.msg-bot-tag')) {
                const foot = oldEl.querySelector('.msg-foot');
                if (foot) {
                  const tag = document.createElement('span');
                  tag.className = 'msg-bot-tag';
                  tag.title = 'Resposta automática enviada pelo robô';
                  tag.textContent = '🤖 Respondido pelo Robô';
                  foot.prepend(tag);
                }
              }
            } else if (can('can_view_audit') && msg.from_me && msg.sent_by_user_name && !oldEl.querySelector('.msg-op-tag')) {
              const foot = oldEl.querySelector('.msg-foot');
              if (foot) {
                const tag = document.createElement('span');
                tag.className = 'msg-op-tag';
                tag.title = `Enviada por ${msg.sent_by_user_name}`;
                tag.textContent = `👤 ${msg.sent_by_user_name}`;
                foot.prepend(tag);
              }
            }
            ensureBubbleMenuTrigger(oldEl, msg.wa_id);
            return;
          }
        }
      }
    }

    arr.push(msg);
    if (!box) return;
    const empty = box.querySelector('.empty-hint');
    if (empty) empty.remove();
    const wrap = document.createElement('div');
    wrap.innerHTML = buildSingleMessageHtml(msg).trim();
    const node = wrap.firstElementChild;
    const typingEl = box.querySelector('[data-typing-bubble]');
    if (node) {
      if (typingEl) box.insertBefore(node, typingEl);
      else box.appendChild(node);
    }
    box.scrollTop = box.scrollHeight;
  }

  function renderMessages() {
    const box = $('messagesList');
    box.classList.toggle('selecting', state.selecting);
    box.innerHTML = buildMessagesHtml(state.messages, state.selectedWaIds);
    const activeTk = state.allTickets.find((x) => x.id === state.activeTicketId);
    syncTypingBubble(box, activeTk);
    box.scrollTop = box.scrollHeight;
    flashHighlightedMessage(box);
  }

  function renderSingleSelectBar() {
    const bar = $('selectBar');
    if (!bar) return;
    bar.classList.toggle('hidden', !state.selecting);
    $('messagesList')?.classList.toggle('selecting', state.selecting);
    const n = state.selectedWaIds.size;
    $('selectCountLabel').textContent = `${n} selecionada${n === 1 ? '' : 's'}`;
    $('btnSelectForward').disabled = n === 0;
    $('btnSelectForward').textContent = n > 0 ? `Encaminhar (${n}) →` : 'Encaminhar →';
    if ($('btnSelectBalloon')) {
      $('btnSelectBalloon').disabled = n === 0;
      $('btnSelectBalloon').textContent = n > 0 ? `📦 Balão (${n})` : '📦 Balão';
    }
    if ($('btnSelectPin')) {
      $('btnSelectPin').disabled = n === 0;
      $('btnSelectPin').textContent = n > 0 ? `📌 Plantão (${n})` : '📌 Plantão';
    }
  }

  $('btnCancelSelect')?.addEventListener('click', () => {
    state.selecting = false;
    state.selectedWaIds.clear();
    renderSingleSelectBar();
    renderMessages();
  });

  $('btnSelectBalloon')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const selectedMsgs = state.messages.filter((m) => state.selectedWaIds.has(m.wa_id));
    if (!selectedMsgs.length || !state.activeTicketId) return;
    openBalloonPickerForMessages({
      ticketId: state.activeTicketId,
      msgs: selectedMsgs,
      anchorEl: e.currentTarget,
      onDone: () => {
        state.selecting = false;
        state.selectedWaIds.clear();
        renderSingleSelectBar();
        renderMessages();
      },
    });
  });

  $('btnSelectPin')?.addEventListener('click', () => {
    const selectedMsgs = state.messages.filter((m) => state.selectedWaIds.has(m.wa_id));
    if (!selectedMsgs.length || !state.activeTicketId) return;
    openPinModalForMessages(state.activeTicketId, selectedMsgs, () => {
      state.selecting = false;
      state.selectedWaIds.clear();
      renderSingleSelectBar();
      renderMessages();
    });
  });

  $('btnSelectForward')?.addEventListener('click', () => {
    // Keep messages in exact chronological reading order when forwarding multiple!
    const ids = state.messages.filter((m) => state.selectedWaIds.has(m.wa_id)).map((m) => m.wa_id);
    if (!ids.length || !state.activeTicketId) return;
    openForwardModal(state.activeTicketId, ids, () => {
      state.selecting = false;
      state.selectedWaIds.clear();
      renderSingleSelectBar();
      renderMessages();
    });
  });

  // --- WHATSAPP-STYLE FLOATING BUBBLE MENU, MULTI-SELECT & FORWARD MODAL ---
  function closeMsgContextMenu() {
    const menu = $('msgContextMenu');
    if (menu) menu.classList.add('hidden');
    document.querySelectorAll('.msg-bubble.menu-open').forEach((b) => b.classList.remove('menu-open'));
    state.ctxTarget = null;
  }

  function setReplyTarget(paneIdx, msg) {
    const quoteBody = getQuoteLabel(msg);
    if (paneIdx === null) {
      state.replyTo = { waId: msg.wa_id, body: quoteBody };
      renderReplyPreview();
      $('chatInput')?.focus();
    } else {
      const pane = state.splitPanes[paneIdx];
      pane.replyTo = { waId: msg.wa_id, body: quoteBody };
      const rp = document.getElementById(`splitReply${paneIdx}`);
      const rpt = document.getElementById(`splitReplyText${paneIdx}`);
      if (rp && rpt) {
        rpt.textContent = quoteBody;
        rp.classList.remove('hidden');
      }
      document.getElementById(`splitInput${paneIdx}`)?.focus();
    }
  }

  function toggleRowSelection(paneIdx, waId, box) {
    if (!waId || String(waId).startsWith('tmp-')) return;
    const set = paneIdx === null ? state.selectedWaIds : state.splitPanes[paneIdx].selectedWaIds;
    const isNow = !set.has(waId);
    if (isNow) set.add(waId);
    else set.delete(waId);

    const row = Array.from(box.querySelectorAll('[data-msg-row]')).find((r) => r.dataset.msgRow === waId);
    if (row) {
      row.classList.toggle('is-selected', isNow);
      const chk = row.querySelector('.msg-check');
      if (chk) chk.textContent = isNow ? '✓' : '';
    }

    if (paneIdx === null) {
      renderSingleSelectBar();
    } else {
      const bar = document.getElementById(`splitSelectBar${paneIdx}`);
      const lbl = document.getElementById(`splitSelectCount${paneIdx}`);
      const fwd = document.getElementById(`splitSelectFwd${paneIdx}`);
      const pinBtn = document.getElementById(`splitSelectPin${paneIdx}`);
      const blBtn = document.getElementById(`splitSelectBalloon${paneIdx}`);
      if (bar) bar.classList.toggle('hidden', !state.splitPanes[paneIdx].selecting);
      if (lbl) lbl.textContent = `${set.size} selecionada${set.size === 1 ? '' : 's'}`;
      if (fwd) {
        fwd.disabled = set.size === 0;
        fwd.textContent = set.size > 0 ? `Encaminhar (${set.size}) →` : 'Encaminhar →';
      }
      if (blBtn) {
        blBtn.disabled = set.size === 0;
        blBtn.textContent = set.size > 0 ? `📦 Balão (${set.size})` : '📦 Balão';
      }
      if (pinBtn) {
        pinBtn.disabled = set.size === 0;
        pinBtn.textContent = set.size > 0 ? `📌 Plantão (${set.size})` : '📌 Plantão';
      }
    }
  }

  function openMsgContextMenu(anchorX, anchorY, { ticketId, paneIdx, msg, bubbleEl }) {
    if (!msg || msg.deleted || String(msg.wa_id || '').startsWith('tmp-')) return;
    closeMsgContextMenu();
    state.ctxTarget = { ticketId, paneIdx, msg };
    bubbleEl?.classList.add('menu-open');

    const menu = $('msgContextMenu');
    const copyable = msg.body && !['[Imagem]', '[Áudio]', '[Vídeo]', '[Figurinha]', '[Documento]', '[call_log]'].includes(msg.body);
    const allowForward = can('can_forward_messages');
    const allowDelete = can('can_delete_messages');
    $('ctxForwardBtn')?.classList.toggle('hidden', !allowForward);
    $('ctxSelectBtn')?.classList.toggle('hidden', !allowForward);
    $('ctxCopyBtn')?.classList.toggle('hidden', !copyable);
    $('ctxDelAllBtn')?.classList.toggle('hidden', !allowDelete || !msg.from_me);
    $('ctxDelMeBtn')?.classList.toggle('hidden', !allowDelete);
    $('ctxDelSep')?.classList.toggle('hidden', !allowDelete);

    menu.querySelectorAll('.ctx-emoji').forEach((btn) => {
      btn.classList.toggle('active', Boolean(msg.reaction) && btn.dataset.react === msg.reaction);
    });

    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 220;
    const mh = menu.offsetHeight || 260;
    const x = Math.max(8, Math.min(anchorX, window.innerWidth - mw - 10));
    const y = Math.max(8, Math.min(anchorY, window.innerHeight - mh - 10));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
  }

  function bindMessagesInteraction(box, getCtx) {
    if (!box || box._wppBound) return;
    box._wppBound = true;

    box.addEventListener('click', async (e) => {
      const ctx = getCtx();
      if (!ctx.ticketId) return;

      const clearReact = e.target.closest('[data-clear-react]');
      if (clearReact) {
        e.stopPropagation();
        const waId = clearReact.dataset.clearReact;
        try {
          await api(`/api/tickets/${ctx.ticketId}/react`, 'POST', { waId, reaction: '' });
        } catch (err) {
          toast(err.message, true);
        }
        return;
      }

      const aiTrBtn = e.target.closest('[data-ai-transcribe]');
      if (aiTrBtn) {
        e.stopPropagation();
        await handleInlineAiMedia(aiTrBtn, aiTrBtn.dataset.aiTranscribe, 'transcribe', box);
        return;
      }

      const aiPhBtn = e.target.closest('[data-ai-photo]');
      if (aiPhBtn) {
        e.stopPropagation();
        await handleInlineAiMedia(aiPhBtn, aiPhBtn.dataset.aiPhoto, 'photo', box);
        return;
      }

      const aiCopy = e.target.closest('[data-ai-copy]');
      if (aiCopy) {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(aiCopy.dataset.aiCopy || '');
          toast(`📋 Copiado: ${aiCopy.dataset.aiCopy}`);
        } catch {}
        return;
      }

      const aiPinBtn = e.target.closest('[data-ai-pin-wa]');
      if (aiPinBtn) {
        e.stopPropagation();
        const waId = aiPinBtn.dataset.aiPinWa;
        const msg = ctx.messages.find((m) => m.wa_id === waId);
        const cached = state.aiInlineCache[waId];
        if (msg) {
          openPinModalForMessages(ctx.ticketId, [msg]);
          if (cached?.summary && $('pinNoteInput')) $('pinNoteInput').value = cached.summary;
        }
        return;
      }

      const menuBtn = e.target.closest('[data-msg-menu]');
      if (menuBtn) {
        e.stopPropagation();
        const waId = menuBtn.dataset.msgMenu;
        const msg = ctx.messages.find((m) => m.wa_id === waId);
        const rect = menuBtn.getBoundingClientRect();
        openMsgContextMenu(rect.right - 215, rect.bottom + 4, {
          ticketId: ctx.ticketId,
          paneIdx: ctx.paneIdx,
          msg,
          bubbleEl: menuBtn.closest('.msg-bubble'),
        });
        return;
      }

      if (ctx.isSelecting()) {
        const row = e.target.closest('[data-msg-row]');
        if (row) {
          e.preventDefault();
          toggleRowSelection(ctx.paneIdx, row.dataset.msgRow, box);
        }
      }
    });

    box.addEventListener('contextmenu', (e) => {
      const bubble = e.target.closest('.msg-bubble');
      if (!bubble) return;
      const ctx = getCtx();
      if (!ctx.ticketId || ctx.isSelecting()) return;
      const msg = ctx.messages.find((m) => m.wa_id === bubble.dataset.msgWa);
      if (!msg || msg.deleted || String(msg.wa_id || '').startsWith('tmp-')) return;
      e.preventDefault();
      openMsgContextMenu(e.clientX, e.clientY, {
        ticketId: ctx.ticketId,
        paneIdx: ctx.paneIdx,
        msg,
        bubbleEl: bubble,
      });
    });

    box.addEventListener('dblclick', (e) => {
      if (e.target.closest('audio, video, a, button')) return;
      const bubble = e.target.closest('.msg-bubble');
      if (!bubble) return;
      const ctx = getCtx();
      if (!ctx.ticketId || ctx.isSelecting()) return;
      const msg = ctx.messages.find((m) => m.wa_id === bubble.dataset.msgWa);
      if (!msg || msg.deleted || String(msg.wa_id || '').startsWith('tmp-')) return;
      setReplyTarget(ctx.paneIdx, msg);
    });
  }

  bindMessagesInteraction($('messagesList'), () => ({
    ticketId: state.activeTicketId,
    paneIdx: null,
    messages: state.messages,
    isSelecting: () => state.selecting,
  }));

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#msgContextMenu') && !e.target.closest('[data-msg-menu]')) {
      closeMsgContextMenu();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (lightboxState.open) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMediaLightbox();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepMediaLightbox(-1);
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepMediaLightbox(1);
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setLightboxZoom(lightboxState.zoom + 0.35);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setLightboxZoom(lightboxState.zoom - 0.35);
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        resetLightboxTransform();
        return;
      }
    }
    if (e.key === 'Escape') {
      closeMsgContextMenu();
      if (!$('forwardModal')?.classList.contains('hidden')) {
        closeForwardModal();
        return;
      }
      if (state.selecting) {
        state.selecting = false;
        state.selectedWaIds.clear();
        renderSingleSelectBar();
        renderMessages();
      }
    }
  });

  $('msgContextMenu')?.addEventListener('click', async (e) => {
    const target = state.ctxTarget;
    if (!target) return;

    const emojiBtn = e.target.closest('[data-react]');
    if (emojiBtn) {
      const clicked = emojiBtn.dataset.react;
      const next = target.msg.reaction === clicked ? '' : clicked;
      closeMsgContextMenu();
      try {
        await api(`/api/tickets/${target.ticketId}/react`, 'POST', { waId: target.msg.wa_id, reaction: next });
      } catch (err) {
        toast(err.message, true);
      }
      return;
    }

    const actionBtn = e.target.closest('[data-ctx-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.ctxAction;
    closeMsgContextMenu();

    if (action === 'reply') {
      setReplyTarget(target.paneIdx, target.msg);
    } else if (action === 'pin') {
      openPinModalForMessages(target.ticketId, [target.msg]);
    } else if (action === 'balloon') {
      const rect = actionBtn.getBoundingClientRect ? actionBtn.getBoundingClientRect() : null;
      openBalloonPickerForMessages({
        ticketId: target.ticketId,
        msgs: [target.msg],
        coords: rect ? { x: rect.left, y: rect.top } : { x: e.clientX, y: e.clientY },
      });
    } else if (action === 'forward' || action === 'select') {
      // WhatsApp Desktop UX: clicking "Encaminhar" enters multi-select mode immediately with this message checked,
      // allowing the operator to select as many additional messages as desired before clicking "Encaminhar (N) →"!
      if (target.paneIdx === null) {
        state.selecting = true;
        if (action === 'forward') state.selectedWaIds.clear();
        state.selectedWaIds.add(target.msg.wa_id);
        renderSingleSelectBar();
        renderMessages();
      } else {
        const pane = state.splitPanes[target.paneIdx];
        pane.selecting = true;
        if (action === 'forward') pane.selectedWaIds.clear();
        pane.selectedWaIds.add(target.msg.wa_id);
        renderSplitPane(target.paneIdx);
      }
    } else if (action === 'copy') {
      try {
        await navigator.clipboard.writeText(target.msg.body || '');
        toast('Texto copiado!');
      } catch {
        toast('Não foi possível copiar o texto.', true);
      }
    } else if (action === 'delete-all' || action === 'delete-me') {
      const forEveryone = action === 'delete-all';
      if (!confirm(forEveryone ? 'Apagar esta mensagem para TODOS na conversa?' : 'Apagar esta mensagem apenas para você?')) return;
      try {
        await api(`/api/tickets/${target.ticketId}/delete-msg`, 'POST', {
          waId: target.msg.wa_id,
          forEveryone,
        });
        toast(forEveryone ? 'Mensagem apagada para todos.' : 'Mensagem apagada.');
      } catch (err) {
        toast(err.message, true);
      }
    }
  });

  // --- FORWARD MODAL (CONVERSATIONS + SYNCED CONTACTS) ---
  function renderForwardList() {
    const q = ($('forwardSearch')?.value || '').trim().toLowerCase();
    const tickets = state.allTickets.filter((t) => {
      if (!q) return true;
      const hay = `${displayContactName(t)} ${t.contact_phone || ''} ${t.session_label || t.session_name || ''}`.toLowerCase();
      return hay.includes(q);
    });

    // Deduplicate synced contacts against existing conversations
    const ticketChatKeys = new Set(state.allTickets.map((t) => `${t.session_name}|${t.chat_id}`));
    const ticketPhoneKeys = new Set(state.allTickets.filter((t) => t.contact_phone).map((t) => `${t.session_name}|${t.contact_phone}`));
    const contacts = state.contacts
      .filter((c) => {
        if (ticketChatKeys.has(`${c.session_name}|${c.chat_id}`)) return false;
        if (c.phone && ticketPhoneKeys.has(`${c.session_name}|${c.phone}`)) return false;
        if (!q) return true;
        const hay = `${c.name || ''} ${c.phone || ''} ${c.session_label || c.session_name || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 120);

    const multi = getKnownSessionNames().length > 1;
    const ticketsHtml = tickets
      .map((t) => {
        const checked = state.forwardState.selectedTargets.has(t.id);
        const accColor = getAccountColor(t.session_name);
        const accLabel = t.session_label || t.session_name;
        return `
          <div class="forward-item ${checked ? 'checked' : ''}" data-fwd-target="${t.id}">
            <span class="forward-check">${checked ? '✓' : ''}</span>
            <div class="avatar">${avatarInnerHtml(t)}</div>
            <div class="forward-info">
              <div class="forward-name">${esc(displayContactName(t))}</div>
              <div class="mono">${esc(formatPhoneDisplay(t))}</div>
            </div>
            ${multi ? `<span class="account-pill"><i style="background:${accColor}"></i>${esc(accLabel)}</span>` : ''}
          </div>
        `;
      })
      .join('');

    const contactsHtml = contacts.length
      ? `<div class="list-section-divider">Contatos do WhatsApp (${contacts.length})</div>` +
        contacts
          .map((c) => {
            const cKey = `${c.session_name}|${c.chat_id}`;
            const checked = state.forwardState.selectedContacts.has(cKey);
            const accColor = getAccountColor(c.session_name);
            const accLabel = c.session_label || c.session_name;
            const label = c.name || formatRawPhone(c.phone);
            const initial = String(label || '?').replace(/^\+?\d[\d\s()-]*$/, '').trim().charAt(0).toUpperCase() || '?';
            return `
              <div class="forward-item ${checked ? 'checked' : ''}" data-fwd-contact="${esc(cKey)}">
                <span class="forward-check">${checked ? '✓' : ''}</span>
                <div class="avatar">${esc(initial)}</div>
                <div class="forward-info">
                  <div class="forward-name">${esc(label)}</div>
                  <div class="mono">${esc(formatRawPhone(c.phone))}</div>
                </div>
                ${multi ? `<span class="account-pill"><i style="background:${accColor}"></i>${esc(accLabel)}</span>` : ''}
              </div>
            `;
          })
          .join('')
      : '';

    $('forwardList').innerHTML =
      ticketsHtml || contactsHtml ? ticketsHtml + contactsHtml : '<div class="empty-hint">Nenhuma conversa ou contato encontrado.</div>';

    $('forwardList').querySelectorAll('[data-fwd-target]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = Number(el.dataset.fwdTarget);
        if (state.forwardState.selectedTargets.has(id)) state.forwardState.selectedTargets.delete(id);
        else state.forwardState.selectedTargets.add(id);
        renderForwardList();
      });
    });

    $('forwardList').querySelectorAll('[data-fwd-contact]').forEach((el) => {
      el.addEventListener('click', () => {
        const key = el.dataset.fwdContact;
        if (state.forwardState.selectedContacts.has(key)) {
          state.forwardState.selectedContacts.delete(key);
        } else {
          const [sn, cid] = key.split('|');
          const c = state.contacts.find((x) => x.session_name === sn && x.chat_id === cid);
          if (c) state.forwardState.selectedContacts.set(key, c);
        }
        renderForwardList();
      });
    });

    const count = state.forwardState.selectedTargets.size + state.forwardState.selectedContacts.size;
    $('forwardSelectedInfo').textContent = count
      ? `${count} destino${count === 1 ? '' : 's'} selecionado${count === 1 ? '' : 's'}`
      : 'Selecione um ou mais destinos';
    $('btnConfirmForward').disabled = count === 0 || state.forwardState.sending;
  }

  function openForwardModal(sourceTicketId, waIds, onDone = null) {
    state.forwardState = {
      sourceTicketId,
      waIds: [...waIds],
      selectedTargets: new Set(),
      selectedContacts: new Map(),
      sending: false,
      onDone,
    };
    $('forwardSummary').textContent = `${waIds.length} mensage${waIds.length === 1 ? 'm' : 'ns'}`;
    $('forwardSearch').value = '';
    $('btnConfirmForward').textContent = 'Encaminhar';
    renderForwardList();
    $('forwardModal').classList.remove('hidden');
    setTimeout(() => $('forwardSearch')?.focus(), 40);
  }

  function closeForwardModal() {
    $('forwardModal').classList.add('hidden');
    state.forwardState.selectedTargets.clear();
    state.forwardState.selectedContacts?.clear();
  }

  $('forwardSearch')?.addEventListener('input', renderForwardList);
  $('btnForwardToPin')?.addEventListener('click', () => {
    const fs = state.forwardState;
    if (!fs.sourceTicketId || !fs.waIds.length) return;
    const allLoaded = [
      ...state.messages,
      ...state.splitPanes.flatMap((p) => p.messages || []),
    ];
    const msgMap = new Map(allLoaded.map((m) => [m.wa_id, m]));
    const msgs = fs.waIds.map((id) => msgMap.get(id) || { wa_id: id, body: 'Mensagem selecionada' });
    const onDone = fs.onDone;
    closeForwardModal();
    openPinModalForMessages(fs.sourceTicketId, msgs, onDone);
  });
  $('btnCloseForward')?.addEventListener('click', closeForwardModal);
  $('btnCancelForward')?.addEventListener('click', closeForwardModal);
  $('btnConfirmForward')?.addEventListener('click', async () => {
    const fs = state.forwardState;
    const targets = Array.from(fs.selectedTargets);
    const targetContacts = Array.from(fs.selectedContacts.values()).map((c) => ({
      sessionName: c.session_name,
      chatId: c.chat_id,
      name: c.name || '',
      phone: c.phone || '',
    }));
    const totalDestinations = targets.length + targetContacts.length;
    if (!fs.sourceTicketId || !fs.waIds.length || !totalDestinations || fs.sending) return;
    fs.sending = true;
    $('btnConfirmForward').disabled = true;
    $('btnConfirmForward').textContent = 'Encaminhando...';
    try {
      await api(`/api/tickets/${fs.sourceTicketId}/forward`, 'POST', {
        waIds: fs.waIds,
        targetTicketIds: targets,
        targetContacts,
      });
      closeForwardModal();
      if (typeof fs.onDone === 'function') fs.onDone();
      toast(
        `${fs.waIds.length} mensage${fs.waIds.length === 1 ? 'm encaminhada' : 'ns encaminhadas'} para ${totalDestinations} destino${totalDestinations === 1 ? '' : 's'}!`
      );
    } catch (err) {
      toast(err.message, true);
      fs.sending = false;
      $('btnConfirmForward').textContent = 'Encaminhar';
      renderForwardList();
    }
  });

  function renderReplyPreview() {
    if (!state.replyTo) {
      $('replyPreview').classList.add('hidden');
      return;
    }
    $('replyPreviewText').textContent = state.replyTo.body || 'Mensagem selecionada';
    $('replyPreview').classList.remove('hidden');
  }

  $('btnCancelReply').addEventListener('click', () => {
    state.replyTo = null;
    renderReplyPreview();
  });

  // --- PASTE SCREENSHOT (Ctrl+V) & DRAG-DROP HELPERS ---
  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  function extractPastedFile(clipboardData) {
    if (!clipboardData) return null;
    const items = Array.from(clipboardData.items || []);
    const imgItem = items.find((it) => it.kind === 'file' && String(it.type || '').startsWith('image/'));
    if (imgItem) return imgItem.getAsFile();
    const anyFileItem = items.find((it) => it.kind === 'file');
    if (anyFileItem) return anyFileItem.getAsFile();
    if (clipboardData.files && clipboardData.files.length) return clipboardData.files[0];
    return null;
  }

  function buildPastedFilename(file) {
    const extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
    if (file.name && file.name !== 'image.png' && file.name !== 'blob') return file.name;
    const ext = extMap[file.type] || 'png';
    const ts = new Date().toTimeString().slice(0, 8).replace(/:/g, '-');
    return `print-${ts}.${ext}`;
  }

  function renderSinglePastePreview() {
    const box = $('pastePreview');
    if (!box) return;
    if (!state.pendingPaste) {
      box.classList.add('hidden');
      $('pastePreviewImg').src = '';
      return;
    }
    $('pastePreviewImg').src = state.pendingPaste.base64;
    $('pastePreviewName').textContent = `${state.pendingPaste.filename} (${state.pendingPaste.sizeKb} KB)`;
    box.classList.remove('hidden');
  }

  async function stageSingleFile(file) {
    if (!file || !state.activeTicketId) {
      toast('Selecione uma conversa antes de colar ou soltar o arquivo.', true);
      return;
    }
    try {
      const base64 = await fileToDataUrl(file);
      const filename = buildPastedFilename(file);
      if (String(file.type || '').startsWith('image/')) {
        state.pendingPaste = {
          base64,
          filename,
          sizeKb: Math.max(1, Math.round((file.size || base64.length * 0.75) / 1024)),
        };
        renderSinglePastePreview();
        $('chatInput')?.focus();
        return;
      }
      await api(`/api/tickets/${state.activeTicketId}/send-file`, 'POST', {
        base64,
        filename,
        caption: $('chatInput').value.trim(),
      });
      $('chatInput').value = '';
      toast(`Arquivo "${filename}" enviado!`);
    } catch (err) {
      toast(err.message, true);
    }
  }

  $('btnCancelPaste')?.addEventListener('click', () => {
    state.pendingPaste = null;
    renderSinglePastePreview();
  });

  // --- AUTO-RESIZE COMPOSER (supports Shift+Enter multi-line like WhatsApp Web) ---
  function autoResizeComposer(el) {
    if (!el || el.tagName !== 'TEXTAREA') return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(132, Math.max(38, el.scrollHeight))}px`;
  }

  // --- SEND TEXT / FILE / AUDIO ---
  async function sendCurrentMessage() {
    if (!state.activeTicketId) return;
    const text = $('chatInput').value.trim();

    if (state.pendingPaste) {
      if (state.sendingPaste) return;
      const ticketId = state.activeTicketId;
      const pending = state.pendingPaste;
      state.sendingPaste = true;
      $('chatInput').value = '';
      autoResizeComposer($('chatInput'));
      $('quickReplyPopup').classList.add('hidden');
      $('pastePreviewName').textContent = `Enviando ${pending.filename}...`;
      try {
        await api(`/api/tickets/${ticketId}/send-file`, 'POST', {
          base64: pending.base64,
          filename: pending.filename,
          caption: text,
        });
        state.pendingPaste = null;
        renderSinglePastePreview();
        toast('Print enviado!');
      } catch (err) {
        if (state.pendingPaste) $('pastePreviewName').textContent = `${pending.filename} (${pending.sizeKb} KB)`;
        toast(err.message, true);
      } finally {
        state.sendingPaste = false;
      }
      return;
    }

    if (!text) return;
    const ticketId = state.activeTicketId;
    const quotedWaId = state.replyTo?.waId || null;
    const quotedBody = state.replyTo?.body || null;
    $('chatInput').value = '';
    autoResizeComposer($('chatInput'));
    state.replyTo = null;
    renderReplyPreview();
    $('quickReplyPopup').classList.add('hidden');

    const tmpId = 'tmp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    const tmpMsg = {
      wa_id: tmpId,
      from_me: true,
      type: 'chat',
      body: text,
      quoted_body: quotedBody,
      ack: 0,
      timestamp: Date.now(),
      _localAt: Date.now(),
    };
    reconcileOrAppendMessage(state.messages, $('messagesList'), tmpMsg, null);

    try {
      const res = await api(`/api/tickets/${ticketId}/send-text`, 'POST', { message: text, quotedWaId });
      if (res?.waId && state.activeTicketId === ticketId) {
        promoteTempBubble(state.messages, $('messagesList'), tmpId, res.waId, 1);
      }
    } catch (err) {
      removeTempBubble(state.messages, $('messagesList'), tmpId);
      toast(err.message, true);
    }
  }

  $('btnSendMsg').addEventListener('click', sendCurrentMessage);
  $('chatInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.repeat) {
      e.preventDefault();
      sendCurrentMessage();
    } else if (e.key === 'Escape' && state.pendingPaste) {
      e.preventDefault();
      state.pendingPaste = null;
      renderSinglePastePreview();
    }
  });

  $('chatInput').addEventListener('input', () => {
    autoResizeComposer($('chatInput'));
    const val = $('chatInput').value;
    if (state.activeTicketId && val.trim() && !val.startsWith('/')) {
      const now = Date.now();
      if (now - state.lastTypingSentAt > 4000) {
        state.lastTypingSentAt = now;
        api(`/api/tickets/${state.activeTicketId}/typing`, 'POST', {}).catch(() => {});
      }
    }
    if (!val.startsWith('/')) {
      $('quickReplyPopup').classList.add('hidden');
      return;
    }
    const q = val.toLowerCase();
    const matches = state.quickReplies.filter((r) => r.shortcut.toLowerCase().includes(q) || r.title.toLowerCase().includes(q));
    if (!matches.length) {
      $('quickReplyPopup').classList.add('hidden');
      return;
    }
    $('quickReplyPopup').innerHTML = matches
      .map((r) => `<div class="qr-item" data-qr-fill="${esc(r.content)}"><strong>${esc(r.shortcut)}</strong> — ${esc(r.title)}<div class="mono">${esc(r.content.slice(0, 90))}</div></div>`)
      .join('');
    $('quickReplyPopup').classList.remove('hidden');
    $('quickReplyPopup').querySelectorAll('[data-qr-fill]').forEach((el) => {
      el.addEventListener('click', () => {
        $('chatInput').value = el.dataset.qrFill;
        autoResizeComposer($('chatInput'));
        $('quickReplyPopup').classList.add('hidden');
        $('chatInput').focus();
      });
    });
  });

  $('btnAttachFile').addEventListener('click', () => $('chatFileInput').click());
  $('chatFileInput').addEventListener('change', async () => {
    const file = $('chatFileInput').files[0];
    if (!file || !state.activeTicketId) return;
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await api(`/api/tickets/${state.activeTicketId}/send-file`, 'POST', {
        base64,
        filename: file.name,
        caption: $('chatInput').value.trim(),
      });
      $('chatInput').value = '';
      $('chatFileInput').value = '';
      toast(`Arquivo "${file.name}" enviado!`);
    } catch (err) {
      toast(err.message, true);
    }
  });

  // --- AUDIO RECORDING (WhatsApp-style live waveform + timer + discard) ---
  const ICON_TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';

  function pickAudioMimeType() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
    const candidates = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm'];
    return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  }

  function formatRecTime(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function friendlyMicError(err) {
    const name = String(err?.name || '');
    const msg = String(err?.message || '');
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return 'Microfone indisponível neste endereço. Abra o CentralZap pelo aplicativo ou em http://127.0.0.1:3456.';
    }
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Permissão de microfone negada. Libere o microfone para o CentralZap e tente novamente.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'Nenhum microfone detectado no computador.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Microfone ocupado por outro aplicativo ou falha no dispositivo de áudio.';
    }
    if (name === 'OverconstrainedError') {
      return 'Configuração de áudio não suportada pelo microfone.';
    }
    return msg ? `Não foi possível iniciar o microfone: ${msg}` : 'Permissão de microfone indisponível.';
  }

  function cancelActiveRecording() {
    const rec = state.recordingTarget;
    if (!rec) return;
    rec.cancelled = true;
    try {
      if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
        state.mediaRecorder.stop();
      } else {
        rec.cleanup?.();
      }
    } catch {
      rec.cleanup?.();
    }
  }

  function mountRecordingBar(rec, composerEl) {
    if (!composerEl || !rec) return;
    const oldBar = composerEl.querySelector('.audio-rec-bar');
    if (oldBar) oldBar.remove();
    composerEl.appendChild(rec.barEl);
    rec.resizeCanvas?.();
  }

  async function toggleAudioRecording(ticketId, btnEl) {
    if (!ticketId) return;

    // Clicking the mic button again while recording on the same chat stops & sends
    if (state.recordingTarget && state.mediaRecorder && state.mediaRecorder.state === 'recording') {
      if (state.recordingTarget.ticketId === ticketId && state.recordingTarget.btnEl === btnEl) {
        state.recordingTarget.cancelled = false;
        state.mediaRecorder.stop();
        return;
      }
      cancelActiveRecording();
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      toast(friendlyMicError(null), true);
      return;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      toast(friendlyMicError(err), true);
      return;
    }

    let mr;
    const chosenMime = pickAudioMimeType();
    try {
      mr = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      toast(friendlyMicError(err), true);
      return;
    }

    const composerEl = btnEl?.closest('.chat-composer');
    const barEl = document.createElement('div');
    barEl.className = 'audio-rec-bar';
    barEl.innerHTML = `
      <button type="button" class="audio-rec-cancel" title="Descartar gravação" aria-label="Descartar gravação">${ICON_TRASH}</button>
      <span class="audio-rec-dot" aria-hidden="true"></span>
      <span class="audio-rec-timer">0:00</span>
      <div class="audio-rec-wave-wrap"><canvas class="audio-rec-canvas"></canvas></div>
      <button type="button" class="audio-rec-send" title="Parar e enviar áudio" aria-label="Parar e enviar áudio">${ICON_SEND}</button>
    `;

    const cancelBtn = barEl.querySelector('.audio-rec-cancel');
    const sendBtn = barEl.querySelector('.audio-rec-send');
    const timerEl = barEl.querySelector('.audio-rec-timer');
    const waveWrap = barEl.querySelector('.audio-rec-wave-wrap');
    const canvas = barEl.querySelector('.audio-rec-canvas');
    const ctx = canvas.getContext('2d');

    const startedAt = Date.now();
    const bars = [];
    let rafId = 0;
    let lastSampleAt = 0;
    let audioCtx = null;
    let analyser = null;
    let timeData = null;

    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        audioCtx = new AC();
        if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
        const source = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
        timeData = new Uint8Array(analyser.fftSize);
      }
    } catch {}

    function resizeCanvas() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(80, Math.floor(canvas.clientWidth || waveWrap.clientWidth - 20 || 220));
      const h = 28;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawWave(now) {
      rafId = requestAnimationFrame(drawWave);
      if (now - lastSampleAt >= 55) {
        lastSampleAt = now;
        let amp = 0.08;
        if (analyser && timeData) {
          analyser.getByteTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i++) {
            const v = (timeData[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / timeData.length);
          amp = Math.min(1, Math.max(0.08, rms * 3.6));
        }
        bars.push(amp);
        const w = Math.max(80, Math.floor(canvas.clientWidth || 220));
        const maxBars = Math.max(12, Math.floor(w / 5));
        if (bars.length > maxBars) bars.splice(0, bars.length - maxBars);
      }

      const w = Math.max(80, Math.floor(canvas.clientWidth || 220));
      const h = 28;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== w * dpr) resizeCanvas();

      ctx.clearRect(0, 0, w, h);
      const barW = 3;
      const gap = 2;
      const step = barW + gap;
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, '#00a884');
      grad.addColorStop(0.6, '#25d366');
      grad.addColorStop(1, '#58f793');
      ctx.fillStyle = grad;

      // Draw scrolling right-to-left like WhatsApp's official voice recorder
      let x = w - barW;
      for (let i = bars.length - 1; i >= 0 && x >= 0; i--) {
        const bh = Math.max(3, Math.round(bars[i] * (h - 4)));
        const y = Math.round((h - bh) / 2);
        const r = Math.min(1.5, bh / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + barW - r, y);
        ctx.quadraticCurveTo(x + barW, y, x + barW, y + r);
        ctx.lineTo(x + barW, y + bh - r);
        ctx.quadraticCurveTo(x + barW, y + bh, x + barW - r, y + bh);
        ctx.lineTo(x + r, y + bh);
        ctx.quadraticCurveTo(x, y + bh, x, y + bh - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
        ctx.fill();
        x -= step;
      }
    }

    const timerId = setInterval(() => {
      timerEl.textContent = formatRecTime(Date.now() - startedAt);
    }, 250);

    let cleaned = false;
    function cleanupResources() {
      if (cleaned) return;
      cleaned = true;
      clearInterval(timerId);
      if (rafId) cancelAnimationFrame(rafId);
      stream.getTracks().forEach((t) => t.stop());
      if (audioCtx) {
        try { audioCtx.close().catch(() => {}); } catch {}
        audioCtx = null;
      }
      if (btnEl) {
        btnEl.classList.remove('recording');
        btnEl.innerHTML = ICON_MIC;
      }
    }

    const rec = {
      ticketId,
      btnEl,
      barEl,
      cancelled: false,
      resizeCanvas,
      cleanup: () => {
        cleanupResources();
        barEl.remove();
        if (state.recordingTarget === rec) state.recordingTarget = null;
      },
    };

    state.mediaRecorder = mr;
    state.recordingTarget = rec;
    state.audioChunks = [];

    cancelBtn.addEventListener('click', () => {
      rec.cancelled = true;
      try {
        if (mr.state !== 'inactive') mr.stop();
        else rec.cleanup();
      } catch {
        rec.cleanup();
      }
    });

    sendBtn.addEventListener('click', () => {
      rec.cancelled = false;
      try {
        if (mr.state === 'recording') mr.stop();
      } catch {
        rec.cleanup();
      }
    });

    mr.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) state.audioChunks.push(e.data);
    };

    mr.onstop = async () => {
      const durationMs = Date.now() - startedAt;
      const wasCancelled = rec.cancelled;
      cleanupResources();

      if (wasCancelled) {
        barEl.remove();
        if (state.recordingTarget === rec) state.recordingTarget = null;
        return;
      }

      const finalMime = mr.mimeType || chosenMime || 'audio/webm';
      const blob = new Blob(state.audioChunks, { type: finalMime });
      if (blob.size === 0 || durationMs < 350) {
        barEl.remove();
        if (state.recordingTarget === rec) state.recordingTarget = null;
        toast('Áudio muito curto.', true);
        return;
      }

      barEl.classList.add('sending');
      waveWrap.innerHTML = '<span class="audio-rec-sending-text">Enviando áudio...</span>';

      try {
        const base64 = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = () => reject(new Error('Falha ao ler áudio gravado.'));
          r.readAsDataURL(blob);
        });
        const filename = finalMime.includes('ogg') ? 'audio.ogg' : 'audio.webm';
        await api(`/api/tickets/${ticketId}/send-audio`, 'POST', { base64, filename });
        toast('Áudio enviado!');
      } catch (err) {
        toast(err.message || 'Falha ao enviar áudio.', true);
      } finally {
        barEl.remove();
        if (state.recordingTarget === rec) state.recordingTarget = null;
      }
    };

    if (composerEl) {
      mountRecordingBar(rec, composerEl);
      rafId = requestAnimationFrame(drawWave);
    } else if (btnEl) {
      btnEl.classList.add('recording');
      btnEl.innerHTML = ICON_STOP;
    }

    mr.start(250);
  }

  $('btnRecordAudio').addEventListener('click', () => toggleAudioRecording(state.activeTicketId, $('btnRecordAudio')));
  $('btnSyncMsgs').addEventListener('click', () => state.activeTicketId && selectTicket(state.activeTicketId, true));

  // Empty state quick buttons
  $('btnEmptySplit')?.addEventListener('click', () => {
    state.splitMode = true;
    localStorage.setItem('wpp_split_mode', '1');
    applyInboxLayoutMode();
  });
  $('btnEmptyNewChat')?.addEventListener('click', () => {
    if ($('ncContactSearch')) $('ncContactSearch').value = '';
    renderNewChatContacts();
    $('newChatModal').classList.remove('hidden');
  });

  // --- SPLIT SCREEN (2 LADO A LADO) ---
  $('btnSplitToggle').addEventListener('click', () => {
    state.splitMode = !state.splitMode;
    localStorage.setItem('wpp_split_mode', state.splitMode ? '1' : '0');
    applyInboxLayoutMode();
  });

  function getPaneTickets(pane) {
    const q = (pane.search || '').trim().toLowerCase();
    return state.allTickets.filter((t) => {
      if (pane.session && t.session_name !== pane.session) return false;
      if (q) {
        const hay = `${t.contact_name || ''} ${t.contact_phone || ''} ${t.last_message_text || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderSplitListHtml(pane, idx) {
    const list = getPaneTickets(pane);
    if (!list.length) return '<div class="empty-hint">Nenhuma conversa nesta conta.</div>';
    return list
      .map((t) => {
        const hasUnread = Number(t.unread_count || 0) > 0;
        const pHtml = presenceListHtml(t);
        const bodyTxt = displayBody(t.last_message_text);
        const radarCls = getTicketRadarClass(t);
        const radarRowHtml = buildTicketRadarRowHtml(t);
        const botRowHtml = isWaitingAfterBot(t)
          ? '<div class="ticket-bot-row"><span class="bot-replied-pill" title="O robô respondeu automaticamente — aguardando atendimento humano">🤖 Robô respondeu</span></div>'
          : '';
        return `
          <div class="ticket-item ${radarCls} ${t.id === pane.ticketId ? 'active' : ''}" data-split-pick="${idx}:${t.id}">
            <div class="avatar">${avatarInnerHtml(t)}</div>
            <div class="ticket-body">
              <div class="ticket-top">
                <span class="ticket-name">${esc(displayContactName(t))}</span>
                <span class="ticket-time ${hasUnread ? 'unread' : ''}">${fmtTime(t.last_message_at)}</span>
              </div>
              <div class="ticket-subrow">
                <div class="ticket-preview ${!pHtml && !bodyTxt ? 'is-empty' : ''}" data-preview-for="${t.id}">${pHtml || esc(bodyTxt || 'Clique para abrir')}</div>
                ${hasUnread ? `<span class="unread-badge">${t.unread_count}</span>` : ''}
              </div>
              ${botRowHtml}
              ${radarRowHtml}
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderSplitListsOnly() {
    [0, 1].forEach((idx) => {
      const listEl = document.getElementById(`splitList${idx}`);
      if (!listEl) return;
      listEl.innerHTML = renderSplitListHtml(state.splitPanes[idx], idx);
      bindSplitListClicks(idx);
    });
  }

  function bindSplitListClicks(idx) {
    const listEl = document.getElementById(`splitList${idx}`);
    if (!listEl) return;
    listEl.querySelectorAll('[data-split-pick]').forEach((el) => {
      el.addEventListener('click', () => {
        const [, tid] = el.dataset.splitPick.split(':');
        selectSplitTicket(idx, Number(tid), false);
      });
    });
  }

  function updateSplitMessagesDOM(idx) {
    const pane = state.splitPanes[idx];
    const box = document.getElementById(`splitMsgs${idx}`);
    if (!box) return;
    box.classList.toggle('selecting', Boolean(pane.selecting));
    box.innerHTML = buildMessagesHtml(pane.messages, pane.selectedWaIds);
    bindMessagesInteraction(box, () => ({
      ticketId: state.splitPanes[idx].ticketId,
      paneIdx: idx,
      messages: state.splitPanes[idx].messages,
      isSelecting: () => Boolean(state.splitPanes[idx].selecting),
    }));
    const activeTk = state.allTickets.find((x) => x.id === pane.ticketId);
    syncTypingBubble(box, activeTk);
    box.scrollTop = box.scrollHeight;
    flashHighlightedMessage(box);
  }

  async function selectSplitTicket(idx, ticketId, forceSync = false) {
    const pane = state.splitPanes[idx];
    state.activeSplitIdx = idx;
    pane.ticketId = ticketId;
    pane.replyTo = null;
    pane.pendingPaste = null;
    pane.selecting = false;
    pane.selectedWaIds.clear();
    closeMsgContextMenu();
    renderSplitPane(idx);
    try {
      const res = await api(`/api/tickets/${ticketId}/messages?sync=${forceSync ? 'true' : 'false'}`);
      if (res.aiCache && typeof res.aiCache === 'object') {
        Object.assign(state.aiInlineCache, res.aiCache);
      }
      pane.messages = res.messages || [];
      updateSplitMessagesDOM(idx);
    } catch (err) {
      toast(err.message, true);
    }
  }

  function renderSplitPanes(autoSelect = false) {
    [0, 1].forEach((idx) => {
      const pane = state.splitPanes[idx];
      if (autoSelect && !pane.ticketId) {
        const first = getPaneTickets(pane)[0];
        if (first) {
          selectSplitTicket(idx, first.id, false);
          return;
        }
      }
      renderSplitPane(idx);
    });
  }

  function updateSplitPaneHeader(idx, ticket) {
    const av = document.getElementById(`splitAvatar${idx}`);
    const nm = document.getElementById(`splitName${idx}`);
    const sb = document.getElementById(`splitSub${idx}`);
    const bt = document.getElementById(`splitBotTag${idx}`);
    const name = displayContactName(ticket);
    const phone = formatPhoneDisplay(ticket);
    if (av) av.innerHTML = avatarInnerHtml(ticket);
    if (nm) nm.textContent = name;
    if (sb) sb.textContent = phone === name ? 'WhatsApp' : phone;
    if (bt) bt.classList.toggle('hidden', !isWaitingAfterBot(ticket));
  }

  function renderSplitPane(idx) {
    const container = document.getElementById(`splitPane${idx}`);
    if (!container) return;
    const pane = state.splitPanes[idx];
    const names = getKnownSessionNames();
    const info = getSessionInfo(pane.session);
    const activeTicket = state.allTickets.find((t) => t.id === pane.ticketId);
    const sh = activeTicket ? presenceHeaderInfo(activeTicket) : { text: '', kind: '' };
    const copReady = Boolean(state.copilotState?.ready);
    const showSplitSum = Boolean(copReady && (state.copilotState?.features?.summarize || state.copilotState?.features?.occurrence));
    const showSplitComp = Boolean(copReady && (state.copilotState?.features?.suggest || state.copilotState?.features?.improve));
    const showSplitRadarBtn = Boolean(copReady && state.copilotState?.features?.radar !== false);
    const splitRadar = activeTicket ? state.radarMap[activeTicket.id] : null;
    const splitShowExtract = Boolean(
      splitRadar &&
        ((splitRadar.extracted && splitRadar.extracted.length) || splitRadar.needs_reply)
    );
    const splitCalm = Boolean(activeTicket && state.radarCalmTone[activeTicket.id]);
    const splitDraftTxt = splitRadar ? (splitCalm ? splitRadar.draft_calm || splitRadar.draft_normal : splitRadar.draft_normal || splitRadar.draft_calm) : '';
    const splitShowDraft = Boolean(
      activeTicket &&
        splitRadar &&
        splitRadar.needs_reply &&
        splitDraftTxt &&
        state.radarDraftDismissed[activeTicket.id] !== splitRadar.last_msg_wa_id
    );

    container.innerHTML = `
      <div class="split-pane-head">
        <div class="row-gap">
          <span id="splitDot${idx}" class="dot ${info.online ? 'ok' : 'warn'}"></span>
          <select id="splitSel${idx}" class="split-pane-select">
            ${names.map((n) => `<option value="${esc(n)}" ${n === pane.session ? 'selected' : ''}>${esc(getSessionInfo(n).label)}</option>`).join('')}
          </select>
        </div>
        <button id="splitToggleList${idx}" class="btn secondary sm">${pane.showList ? '◀ Lista' : '☰ Lista'}</button>
      </div>
      <div class="split-pane-body">
        <div class="split-sidebar ${pane.showList ? '' : 'hidden-list'}">
          <div class="split-search-wrap">
            <input id="splitSearch${idx}" type="text" value="${esc(pane.search)}" placeholder="Buscar em ${esc(info.label)}..." />
          </div>
          <div id="splitList${idx}" class="tickets-list">${renderSplitListHtml(pane, idx)}</div>
        </div>
        <div class="col-chat">
          ${
            activeTicket
              ? `
            <div class="chat-active">
              <div class="chat-head">
                <div class="chat-head-info">
                  <div id="splitAvatar${idx}" class="avatar">${avatarInnerHtml(activeTicket)}</div>
                  <div style="min-width:0">
                    <div class="chat-head-title-row">
                      <div id="splitName${idx}" class="chat-name">${esc(displayContactName(activeTicket))}</div>
                      <span id="splitBotTag${idx}" class="bot-replied-pill ${isWaitingAfterBot(activeTicket) ? '' : 'hidden'}" title="O robô respondeu automaticamente — aguardando atendimento humano">🤖 Robô respondeu</span>
                    </div>
                    <div id="splitSub${idx}" class="mono ${sh.text ? 'hidden' : ''}">${esc(formatPhoneDisplay(activeTicket) === displayContactName(activeTicket) ? 'WhatsApp' : formatPhoneDisplay(activeTicket))}</div>
                    <div id="splitPresence${idx}" class="presence-line ${sh.text ? '' : 'hidden'} ${sh.kind === 'online' ? 'is-online' : ''}">${sh.kind === 'typing' ? `<span>${esc(sh.text)}</span><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>` : esc(sh.text)}</div>
                  </div>
                </div>
                <div class="row-gap">
                  ${!activeTicket.is_group && info.online ? `<button id="splitCall${idx}" type="button" class="btn icon-btn sm-icon call-head-btn" title="Ligar pelo WhatsApp">${ICON_PHONE}</button>` : ''}
                  ${showSplitRadarBtn ? `<button id="splitAiRadar${idx}" type="button" class="btn chat-radar-btn sm" title="Analisar conversa no Radar IA (extrai dados e prepara resposta)">⚡</button>` : ''}
                  ${showSplitSum ? `<button id="splitAiSum${idx}" type="button" class="btn chat-ai-btn sm" title="Resumir conversa ou gerar ocorrência (Copiloto IA)">✨</button>` : ''}
                  <button id="splitSync${idx}" class="btn icon-btn sm-icon" title="Sincronizar">${ICON_SYNC}</button>
                </div>
              </div>
              ${
                splitShowExtract
                  ? `<div id="splitRadarExtract${idx}" class="radar-extract-bar">
                      <span class="radar-extract-lbl">✨</span>
                      <div class="radar-extract-chips">
                        ${(splitRadar.extracted || [])
                          .map((it) => `<button type="button" class="radar-data-chip" data-radar-copy="${esc(it.value)}">📋 <em>${esc(it.label)}:</em> <strong>${esc(it.value)}</strong></button>`)
                          .join('')}
                      </div>
                      <div class="radar-extract-actions">
                        ${splitRadar.pin_suggestion ? `<button id="splitRadarPin${idx}" type="button" class="radar-mini-btn pin" title="Mandar p/ Plantão">📌</button>` : ''}
                        ${splitRadar.needs_reply ? `<button id="splitRadarDismiss${idx}" type="button" class="radar-mini-btn ok" title="Marcar sem pendência">✓ Ok</button>` : ''}
                      </div>
                    </div>`
                  : ''
              }
              <div id="splitMsgs${idx}" class="messages-list"></div>
              <div id="splitReply${idx}" class="reply-preview ${pane.replyTo ? '' : 'hidden'}">
                <div>
                  <div class="mono">Respondendo:</div>
                  <div id="splitReplyText${idx}" class="reply-text">${esc(pane.replyTo?.body || '')}</div>
                </div>
                <button id="splitCancelReply${idx}" class="btn ghost sm">✕</button>
              </div>
              <div id="splitPaste${idx}" class="paste-preview ${pane.pendingPaste ? '' : 'hidden'}">
                <img id="splitPasteImg${idx}" class="paste-thumb" src="${pane.pendingPaste ? pane.pendingPaste.base64 : ''}" alt="Prévia do print" />
                <div class="paste-meta">
                  <div id="splitPasteName${idx}" class="paste-name">${pane.pendingPaste ? `${esc(pane.pendingPaste.filename)} (${pane.pendingPaste.sizeKb} KB)` : 'Print colado'}</div>
                  <div class="mono">Legenda opcional + <strong>Enter</strong> para enviar (<strong>Esc</strong> cancela)</div>
                </div>
                <button id="splitCancelPaste${idx}" class="btn ghost sm" title="Cancelar imagem">✕</button>
              </div>
              <div id="splitSelectBar${idx}" class="select-bar ${pane.selecting ? '' : 'hidden'}">
                <div class="row-gap">
                  <button id="splitCancelSelect${idx}" class="btn ghost sm" title="Cancelar seleção">✕</button>
                  <strong id="splitSelectCount${idx}">${pane.selectedWaIds.size} selecionada${pane.selectedWaIds.size === 1 ? '' : 's'}</strong>
                </div>
                <div class="row-gap">
                  <button id="splitSelectBalloon${idx}" type="button" class="btn chat-balloon-btn sm" ${pane.selectedWaIds.size ? '' : 'disabled'}>${pane.selectedWaIds.size ? `📦 Balão (${pane.selectedWaIds.size})` : '📦 Balão'}</button>
                  <button id="splitSelectPin${idx}" type="button" class="btn pin-action-btn sm" ${pane.selectedWaIds.size ? '' : 'disabled'}>${pane.selectedWaIds.size ? `📌 Plantão (${pane.selectedWaIds.size})` : '📌 Plantão'}</button>
                  <button id="splitSelectFwd${idx}" class="btn primary sm" ${pane.selectedWaIds.size ? '' : 'disabled'}>${pane.selectedWaIds.size ? `Encaminhar (${pane.selectedWaIds.size}) →` : 'Encaminhar →'}</button>
                </div>
              </div>
              ${
                splitShowDraft
                  ? `<div id="splitRadarDraft${idx}" class="radar-draft-bar compact">
                      <div class="radar-draft-head">
                        <span class="radar-draft-title">✨ Resposta pronta${splitRadar.condo_rule_matched ? ` • ${esc(splitRadar.condo_rule_matched)}` : ''}</span>
                        <span class="radar-draft-safe">Revise antes</span>
                      </div>
                      <div class="radar-draft-text">${esc(splitDraftTxt)}</div>
                      <div class="radar-draft-actions">
                        <button id="splitRadarUse${idx}" type="button" class="btn primary sm">✓ Usar</button>
                        <button id="splitRadarTone${idx}" type="button" class="btn secondary sm">${splitCalm ? '↩️ Padrão' : '🕊️ Diplomática'}</button>
                        <button id="splitRadarClose${idx}" type="button" class="btn ghost sm">✕</button>
                      </div>
                    </div>`
                  : ''
              }
              <div class="chat-composer">
                <input id="splitFile${idx}" type="file" class="hidden" />
                ${showSplitComp ? `<button id="splitAiComp${idx}" type="button" class="btn ai-compose-btn" title="Copiloto IA: clique com o campo vazio para Sugerir Resposta, ou com texto para Melhorar (Shift+Clique = Tom Diplomático)">✨</button>` : ''}
                <button id="splitEmoji${idx}" type="button" class="btn icon-btn" title="Emojis">${ICON_EMOJI}</button>
                <button id="splitAttach${idx}" class="btn icon-btn" title="Anexar arquivo">${ICON_ATTACH}</button>
                <textarea id="splitInput${idx}" rows="1" placeholder="Responder em ${esc(info.label)}... (Shift+Enter pula linha)"></textarea>
                <button id="splitMic${idx}" class="btn icon-btn" title="Gravar áudio">${ICON_MIC}</button>
                <button id="splitSend${idx}" class="btn send-btn" title="Enviar">${ICON_SEND}</button>
              </div>
            </div>
          `
              : `<div class="chat-empty"><div class="chat-empty-card"><h2>${esc(info.label)}</h2><p class="muted">Selecione uma conversa à esquerda para responder.</p></div></div>`
          }
        </div>
      </div>
    `;

    document.getElementById(`splitSel${idx}`).addEventListener('change', (e) => {
      pane.session = e.target.value;
      pane.ticketId = null;
      pane.messages = [];
      pane.replyTo = null;
      renderSplitPane(idx);
    });

    document.getElementById(`splitToggleList${idx}`).addEventListener('click', () => {
      pane.showList = !pane.showList;
      renderSplitPane(idx);
    });

    document.getElementById(`splitSearch${idx}`).addEventListener('input', (e) => {
      pane.search = e.target.value;
      const listEl = document.getElementById(`splitList${idx}`);
      listEl.innerHTML = renderSplitListHtml(pane, idx);
      bindSplitListClicks(idx);
    });

    bindSplitListClicks(idx);

    if (activeTicket) {
      updateSplitMessagesDOM(idx);
      document.getElementById(`splitSync${idx}`).addEventListener('click', () => selectSplitTicket(idx, activeTicket.id, true));
      document.getElementById(`splitAiRadar${idx}`)?.addEventListener('click', (e) => {
        runManualRadarForTicket(activeTicket.id, e.currentTarget);
      });
      document.getElementById(`splitRadarExtract${idx}`)?.querySelectorAll('[data-radar-copy]').forEach((chip) => {
        chip.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(chip.dataset.radarCopy || '');
            toast(`📋 Copiado: ${chip.dataset.radarCopy}`);
          } catch {}
        });
      });
      document.getElementById(`splitRadarPin${idx}`)?.addEventListener('click', () => {
        openPinFromRadar(activeTicket.id);
      });
      document.getElementById(`splitRadarDismiss${idx}`)?.addEventListener('click', () => {
        dismissRadarForTicket(activeTicket.id);
      });
      document.getElementById(`splitRadarUse${idx}`)?.addEventListener('click', () => {
        const inp = document.getElementById(`splitInput${idx}`);
        if (inp && splitDraftTxt) {
          inp.value = splitDraftTxt;
          autoResizeComposer(inp);
          inp.focus();
          toast('✨ Rascunho inserido! Revise e aperte Enter.');
        }
      });
      document.getElementById(`splitRadarTone${idx}`)?.addEventListener('click', () => {
        state.radarCalmTone[activeTicket.id] = !state.radarCalmTone[activeTicket.id];
        renderSplitPane(idx);
      });
      document.getElementById(`splitRadarClose${idx}`)?.addEventListener('click', () => {
        if (splitRadar) state.radarDraftDismissed[activeTicket.id] = splitRadar.last_msg_wa_id || '1';
        renderSplitPane(idx);
      });
      document.getElementById(`splitCall${idx}`)?.addEventListener('click', () => {
        startVoiceCallForTicket(activeTicket.id);
      });
      document.getElementById(`splitAiSum${idx}`)?.addEventListener('click', () => {
        if (state.copilotState?.features?.summarize) runChatSummary(activeTicket.id);
        else runChatOccurrence(activeTicket.id);
      });
      document.getElementById(`splitAiComp${idx}`)?.addEventListener('click', (e) => {
        runComposeAssist(activeTicket.id, document.getElementById(`splitInput${idx}`), e.currentTarget, Boolean(e.shiftKey));
      });
      document.getElementById(`splitAiComp${idx}`)?.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        runComposeAssist(activeTicket.id, document.getElementById(`splitInput${idx}`), e.currentTarget, true);
      });
      document.getElementById(`splitCancelReply${idx}`).addEventListener('click', () => {
        pane.replyTo = null;
        document.getElementById(`splitReply${idx}`).classList.add('hidden');
      });

      const refreshSplitPasteUI = () => {
        const box = document.getElementById(`splitPaste${idx}`);
        const img = document.getElementById(`splitPasteImg${idx}`);
        const nm = document.getElementById(`splitPasteName${idx}`);
        if (!box) return;
        if (!pane.pendingPaste) {
          box.classList.add('hidden');
          if (img) img.src = '';
          return;
        }
        if (img) img.src = pane.pendingPaste.base64;
        if (nm) nm.textContent = `${pane.pendingPaste.filename} (${pane.pendingPaste.sizeKb} KB)`;
        box.classList.remove('hidden');
      };

      document.getElementById(`splitCancelPaste${idx}`).addEventListener('click', () => {
        pane.pendingPaste = null;
        refreshSplitPasteUI();
      });

      document.getElementById(`splitCancelSelect${idx}`).addEventListener('click', () => {
        pane.selecting = false;
        pane.selectedWaIds.clear();
        renderSplitPane(idx);
      });

      document.getElementById(`splitSelectBalloon${idx}`)?.addEventListener('click', (e) => {
        e.stopPropagation();
        const selectedMsgs = pane.messages.filter((m) => pane.selectedWaIds.has(m.wa_id));
        if (!selectedMsgs.length) return;
        openBalloonPickerForMessages({
          ticketId: activeTicket.id,
          msgs: selectedMsgs,
          anchorEl: e.currentTarget,
          onDone: () => {
            pane.selecting = false;
            pane.selectedWaIds.clear();
            renderSplitPane(idx);
          },
        });
      });

      document.getElementById(`splitSelectPin${idx}`)?.addEventListener('click', () => {
        const selectedMsgs = pane.messages.filter((m) => pane.selectedWaIds.has(m.wa_id));
        if (!selectedMsgs.length) return;
        openPinModalForMessages(activeTicket.id, selectedMsgs, () => {
          pane.selecting = false;
          pane.selectedWaIds.clear();
          renderSplitPane(idx);
        });
      });

      document.getElementById(`splitSelectFwd${idx}`).addEventListener('click', () => {
        const ids = pane.messages.filter((m) => pane.selectedWaIds.has(m.wa_id)).map((m) => m.wa_id);
        if (!ids.length) return;
        openForwardModal(activeTicket.id, ids, () => {
          pane.selecting = false;
          pane.selectedWaIds.clear();
          renderSplitPane(idx);
        });
      });

      const sendSplitMsg = async () => {
        const inp = document.getElementById(`splitInput${idx}`);
        const text = inp.value.trim();

        if (pane.pendingPaste) {
          if (pane.sendingPaste) return;
          const pending = pane.pendingPaste;
          pane.sendingPaste = true;
          inp.value = '';
          autoResizeComposer(inp);
          const nm = document.getElementById(`splitPasteName${idx}`);
          if (nm) nm.textContent = `Enviando ${pending.filename}...`;
          try {
            await api(`/api/tickets/${activeTicket.id}/send-file`, 'POST', {
              base64: pending.base64,
              filename: pending.filename,
              caption: text,
            });
            pane.pendingPaste = null;
            refreshSplitPasteUI();
            toast('Print enviado!');
          } catch (err) {
            if (pane.pendingPaste && nm) nm.textContent = `${pending.filename} (${pending.sizeKb} KB)`;
            toast(err.message, true);
          } finally {
            pane.sendingPaste = false;
          }
          return;
        }

        if (!text) return;
        const quotedWaId = pane.replyTo?.waId || null;
        const quotedBody = pane.replyTo?.body || null;
        inp.value = '';
        autoResizeComposer(inp);
        pane.replyTo = null;
        document.getElementById(`splitReply${idx}`).classList.add('hidden');

        const tmpId = 'tmp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
        const tmpMsg = {
          wa_id: tmpId,
          from_me: true,
          type: 'chat',
          body: text,
          quoted_body: quotedBody,
          ack: 0,
          timestamp: Date.now(),
          _localAt: Date.now(),
        };
        const msgBox = document.getElementById(`splitMsgs${idx}`);
        reconcileOrAppendMessage(pane.messages, msgBox, tmpMsg, null);

        try {
          const res = await api(`/api/tickets/${activeTicket.id}/send-text`, 'POST', { message: text, quotedWaId });
          if (res?.waId && pane.ticketId === activeTicket.id) {
            promoteTempBubble(pane.messages, document.getElementById(`splitMsgs${idx}`), tmpId, res.waId, 1);
          }
        } catch (err) {
          removeTempBubble(pane.messages, document.getElementById(`splitMsgs${idx}`), tmpId);
          toast(err.message, true);
        }
      };

      document.getElementById(`splitSend${idx}`).addEventListener('click', sendSplitMsg);
      const inpEl = document.getElementById(`splitInput${idx}`);
      document.getElementById(`splitEmoji${idx}`).addEventListener('click', (e) => {
        e.stopPropagation();
        toggleEmojiPicker(e.currentTarget, inpEl);
      });
      inpEl.addEventListener('focus', () => {
        state.activeSplitIdx = idx;
      });
      inpEl.addEventListener('input', () => autoResizeComposer(inpEl));
      inpEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.repeat) {
          e.preventDefault();
          sendSplitMsg();
        } else if (e.key === 'Escape' && pane.pendingPaste) {
          e.preventDefault();
          pane.pendingPaste = null;
          refreshSplitPasteUI();
        }
      });

      const chatCol = container.querySelector('.col-chat');
      if (chatCol) {
        chatCol.addEventListener('click', () => {
          state.activeSplitIdx = idx;
        });
        chatCol.addEventListener('dragover', (e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            chatCol.classList.add('drag-active');
          }
        });
        chatCol.addEventListener('dragleave', () => chatCol.classList.remove('drag-active'));
        chatCol.addEventListener('drop', async (e) => {
          e.preventDefault();
          chatCol.classList.remove('drag-active');
          const file = e.dataTransfer?.files?.[0];
          if (file) await stageSplitFile(idx, file);
        });
      }
      inpEl.addEventListener('input', () => {
        if (inpEl.value.trim() && Date.now() - pane.lastTypingAt > 4000) {
          pane.lastTypingAt = Date.now();
          api(`/api/tickets/${activeTicket.id}/typing`, 'POST', {}).catch(() => {});
        }
      });

      const fileEl = document.getElementById(`splitFile${idx}`);
      document.getElementById(`splitAttach${idx}`).addEventListener('click', () => fileEl.click());
      fileEl.addEventListener('change', async () => {
        const file = fileEl.files[0];
        if (!file) return;
        try {
          const base64 = await new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(r.result);
            r.onerror = reject;
            r.readAsDataURL(file);
          });
          await api(`/api/tickets/${activeTicket.id}/send-file`, 'POST', {
            base64,
            filename: file.name,
            caption: inpEl.value.trim(),
          });
          inpEl.value = '';
          fileEl.value = '';
          toast(`Arquivo "${file.name}" enviado!`);
        } catch (err) {
          toast(err.message, true);
        }
      });

      const micBtn = document.getElementById(`splitMic${idx}`);
      micBtn.addEventListener('click', () => toggleAudioRecording(activeTicket.id, micBtn));
      if (state.recordingTarget && state.recordingTarget.ticketId === activeTicket.id && state.recordingTarget.barEl) {
        state.recordingTarget.btnEl = micBtn;
        mountRecordingBar(state.recordingTarget, micBtn.closest('.chat-composer'));
      }
    }
  }

  // --- CHAT FILTERS ---
  document.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.chatFilter = btn.dataset.chatFilter || 'all';
      refilterTickets();
    });
  });

  $('ticketSearch').addEventListener('input', () => {
    clearTimeout($('ticketSearch')._t);
    $('ticketSearch')._t = setTimeout(refilterTickets, 150);
  });

  // --- NEW CHAT MODAL (WITH SYNCED CONTACTS PICKER) ---
  function renderNewChatContacts() {
    const box = $('ncContactList');
    if (!box) return;
    const sess = $('ncSession')?.value || '';
    const q = ($('ncContactSearch')?.value || '').trim().toLowerCase();
    const list = state.contacts
      .filter((c) => {
        if (sess && c.session_name !== sess) return false;
        if (!q) return true;
        return `${c.name || ''} ${c.phone || ''}`.toLowerCase().includes(q);
      })
      .slice(0, 80);

    box.innerHTML = list.length
      ? list
          .map((c) => {
            const label = c.name || formatRawPhone(c.phone);
            const ph = c.phone ? formatRawPhone(c.phone) : 'WhatsApp';
            return `
              <div class="nc-contact-item" data-nc-pick="${esc(c.session_name)}|${esc(c.chat_id)}">
                <span class="nc-contact-name">${esc(label)}</span>
                <span class="nc-contact-phone">${esc(ph)}</span>
              </div>
            `;
          })
          .join('')
      : '<div class="mono" style="padding:8px;text-align:center">Nenhum contato sincronizado nesta conta.</div>';

    box.querySelectorAll('[data-nc-pick]').forEach((el) => {
      el.addEventListener('click', () => {
        const [sn, cid] = el.dataset.ncPick.split('|');
        const c = state.contacts.find((x) => x.session_name === sn && x.chat_id === cid);
        if (!c) return;
        $('ncPhone').value = c.phone || c.chat_id;
        $('ncName').value = c.name || '';
        $('ncMessage')?.focus();
      });
    });
  }

  $('ncSession')?.addEventListener('change', renderNewChatContacts);
  $('ncContactSearch')?.addEventListener('input', renderNewChatContacts);

  $('btnNewChatModal').addEventListener('click', () => {
    if ($('ncContactSearch')) $('ncContactSearch').value = '';
    renderNewChatContacts();
    $('newChatModal').classList.remove('hidden');
  });
  $('btnCancelNewChat').addEventListener('click', () => $('newChatModal').classList.add('hidden'));
  $('btnConfirmNewChat').addEventListener('click', async () => {
    const session = $('ncSession').value;
    if (!session) return toast('Conecte pelo menos uma conta WhatsApp primeiro.', true);
    try {
      const res = await api(`/api/sessions/${encodeURIComponent(session)}/new-chat`, 'POST', {
        phone: $('ncPhone').value,
        name: $('ncName').value,
        unit_info: '',
        message: $('ncMessage').value,
      });
      $('newChatModal').classList.add('hidden');
      $('ncPhone').value = '';
      $('ncName').value = '';
      $('ncMessage').value = '';
      upsertLocalTicket(res.ticket);
      openTicketDirect(res.ticket);
    } catch (err) {
      toast(err.message, true);
    }
  });

  // --- CONTAS WHATSAPP ---
  function openEditPhoneModal(sessionName) {
    const info = getSessionInfo(sessionName);
    state.editingSession = sessionName;
    $('epSessionName').textContent = sessionName;
    $('epLabel').value = info.label || sessionName;
    $('epMaxAuto').value = info.max_auto_per_hour ?? 40;
    $('epPauseMin').value = info.human_pause_minutes ?? 60;
    $('epAutoReply').checked = Boolean(info.auto_reply_enabled);
    $('epIgnoreGroups').checked = Boolean(info.ignore_groups);
    $('editPhoneModal').classList.remove('hidden');
  }

  $('btnCancelEditPhone').addEventListener('click', () => {
    state.editingSession = null;
    $('editPhoneModal').classList.add('hidden');
  });

  $('btnSaveEditPhone').addEventListener('click', async () => {
    if (!state.editingSession) return;
    try {
      await api(`/api/sessions/${encodeURIComponent(state.editingSession)}/config`, 'POST', {
        label: $('epLabel').value.trim() || state.editingSession,
        max_auto_per_hour: Number($('epMaxAuto').value || 40),
        human_pause_minutes: Number($('epPauseMin').value || 60),
        auto_reply_enabled: $('epAutoReply').checked,
        ignore_groups: $('epIgnoreGroups').checked,
      });
      $('editPhoneModal').classList.add('hidden');
      state.editingSession = null;
      await loadTickets();
      renderConnections();
      toast('Conta atualizada com sucesso!');
    } catch (err) {
      toast(err.message, true);
    }
  });

  function renderConnections() {
    const allNames = getKnownSessionNames();
    const cards = allNames.map((n) => getSessionInfo(n));

    $('connectionsList').innerHTML = cards.length
      ? cards
          .map((s) => {
            const isConnected = s.status === 'connected';
            const isStarting = s.status === 'starting' || s.status === 'qr' || s.health === 'reconnecting';
            const badgeClass =
              { ok: 'ok', offline: 'err', reconnecting: 'warn', starting: 'warn', closed: '', disconnected: '' }[s.health] || '';
            const badgeText =
              {
                ok: '● Online',
                offline: 'Offline',
                reconnecting: 'Reconectando',
                starting: 'Iniciando',
                closed: 'Desconectada',
                disconnected: 'Desconectada',
              }[s.health] || s.status;
            const accColor = getAccountColor(s.name);
            const unread = state.allTickets.filter((t) => t.session_name === s.name && Number(t.unread_count || 0) > 0).length;

            return `
        <div class="conn-card">
          <div class="row-gap" style="justify-content:space-between">
            <div class="row-gap">
              <span class="dot" style="background:${accColor}"></span>
              <div>
                <strong>${esc(s.label || s.name)}</strong>
                <span class="mono">(${esc(s.name)})</span>
              </div>
            </div>
            <div class="row-gap">
              ${unread > 0 ? `<span class="unread-badge">${unread}</span>` : ''}
              <span class="pill ${badgeClass}">${esc(badgeText)}</span>
            </div>
          </div>
          ${s.health !== 'ok' && s.health_message ? `<div class="alert err">${esc(s.health_message)}</div>` : ''}
          <div class="mono mt-8">Auto-Msg: ${s.auto_reply_enabled ? 'ON' : 'OFF'} • Grupos: ${s.ignore_groups ? 'ocultos' : 'visíveis'} • Máx. ${s.max_auto_per_hour}/h • Pausa ${s.human_pause_minutes} min</div>
          ${s.hostDevice?.id ? `<div class="mono mt-8">${esc(s.hostDevice.pushname || '')} (${esc(s.hostDevice.id)})</div>` : ''}
          ${s.loading ? `<div class="mono mt-8">Carregando WhatsApp: ${s.loading.percent}%</div>` : ''}
          ${s.error ? `<div class="alert err">${esc(s.error)}</div>` : ''}
          ${s.qr ? `<div class="qr-wrap"><img src="${s.qr}" alt="QR Code" /><div>Escaneie no WhatsApp &gt; Aparelhos conectados (tentativa ${s.qrAttempts})</div></div>` : ''}
          <div class="row-gap mt-12" style="flex-wrap:wrap">
            ${!isConnected && !isStarting ? `<button class="btn primary sm" data-reconn-s="${esc(s.name)}">Reconectar</button>` : ''}
            <button class="btn secondary sm" data-edit-s="${esc(s.name)}">Editar</button>
            <button class="btn secondary sm" data-toggle-auto="${esc(s.name)}" data-enabled="${!s.auto_reply_enabled}">
              Auto-Msg: ${s.auto_reply_enabled ? 'ON' : 'OFF'}
            </button>
            <button class="btn secondary sm" data-toggle-groups="${esc(s.name)}" data-hide="${!s.ignore_groups}">
              Grupos: ${s.ignore_groups ? 'ocultos' : 'visíveis'}
            </button>
            ${isConnected ? `<button class="btn secondary sm" data-sync-s="${esc(s.name)}">↻ Sincronizar Tudo</button>` : ''}
            ${isConnected || isStarting ? `<button class="btn secondary sm" data-close-s="${esc(s.name)}">Desconectar</button>` : ''}
            ${isConnected ? `<button class="btn danger sm" data-logout-s="${esc(s.name)}">Deslogar WhatsApp</button>` : ''}
            <button class="btn danger sm" data-delete-s="${esc(s.name)}">Excluir</button>
          </div>
        </div>
      `;
          })
          .join('')
      : '<div class="empty-hint">Nenhuma conta cadastrada ainda. Conecte uma conta ao lado para começar.</div>';

    $('connectionsList').querySelectorAll('[data-reconn-s]').forEach((b) =>
      b.addEventListener('click', () => startSession({ name: b.dataset.reconnS }))
    );
    $('connectionsList').querySelectorAll('[data-edit-s]').forEach((b) =>
      b.addEventListener('click', () => openEditPhoneModal(b.dataset.editS))
    );
    $('connectionsList').querySelectorAll('[data-toggle-auto]').forEach((b) =>
      b.addEventListener('click', async () => {
        await api(`/api/sessions/${encodeURIComponent(b.dataset.toggleAuto)}/config`, 'POST', {
          auto_reply_enabled: b.dataset.enabled === 'true',
        });
        toast('Auto-mensagem atualizada!');
      })
    );
    $('connectionsList').querySelectorAll('[data-toggle-groups]').forEach((b) =>
      b.addEventListener('click', async () => {
        await api(`/api/sessions/${encodeURIComponent(b.dataset.toggleGroups)}/config`, 'POST', {
          ignore_groups: b.dataset.hide === 'true',
        });
        await loadTickets();
        toast('Visibilidade de grupos atualizada.');
      })
    );
    $('connectionsList').querySelectorAll('[data-sync-s]').forEach((b) =>
      b.addEventListener('click', async () => {
        const origText = b.textContent;
        b.disabled = true;
        b.textContent = 'Sincronizando...';
        try {
          const res = await api(`/api/sessions/${encodeURIComponent(b.dataset.syncS)}/sync`, 'POST');
          await Promise.all([loadTickets(), loadContacts()]);
          toast(`Sincronizado: ${res.chatsCount || 0} conversas e ${res.contactsCount || 0} contatos!`);
        } catch (err) {
          toast(err.message, true);
        } finally {
          b.disabled = false;
          b.textContent = origText;
        }
      })
    );
    $('connectionsList').querySelectorAll('[data-close-s]').forEach((b) =>
      b.addEventListener('click', () => api(`/api/sessions/${encodeURIComponent(b.dataset.closeS)}/close`, 'POST'))
    );
    $('connectionsList').querySelectorAll('[data-logout-s]').forEach((b) =>
      b.addEventListener('click', () => {
        if (confirm(`Deslogar "${b.dataset.logoutS}" do WhatsApp? Será preciso ler o QR Code novamente.`)) {
          api(`/api/sessions/${encodeURIComponent(b.dataset.logoutS)}/logout`, 'POST');
        }
      })
    );
    $('connectionsList').querySelectorAll('[data-delete-s]').forEach((b) =>
      b.addEventListener('click', async () => {
        const name = b.dataset.deleteS;
        if (!confirm(`Excluir permanentemente a conta "${name}"?\n\nIsso fecha a conexão (se ativa), apaga a sessão salva e remove as conversas dessa conta do sistema.`)) {
          return;
        }
        try {
          await api(`/api/sessions/${encodeURIComponent(name)}?deleteHistory=true`, 'DELETE');
          if (state.sessionFilter === name) state.sessionFilter = 'all';
          state.splitPanes.forEach((p) => {
            if (p.session === name) {
              p.session = '';
              p.ticketId = null;
              p.messages = [];
            }
          });
          await loadTickets();
          renderConnections();
          toast(`Conta "${name}" excluída.`);
        } catch (err) {
          toast(err.message, true);
        }
      })
    );
  }

  async function startSession(opts) {
    try {
      const payload = { name: opts.name, headless: $('newSessionHeadless').checked };
      for (const key of ['label', 'auto_reply_enabled']) {
        if (opts[key] !== undefined) payload[key] = opts[key];
      }
      await api('/api/sessions', 'POST', payload);
      toast(`Conta "${opts.name}" iniciando...`);
    } catch (err) {
      toast(err.message, true);
    }
  }

  $('btnConnectSession').addEventListener('click', () =>
    startSession({
      name: $('newSessionName').value.trim(),
      label: $('newSessionLabel').value.trim(),
      auto_reply_enabled: $('newSessionAutoReply').checked,
    })
  );

  // --- RESPOSTAS RÁPIDAS & MENSAGENS AUTOMÁTICAS ---
  $('ruleType').addEventListener('change', () => {
    const t = $('ruleType').value;
    $('ruleKeywordsWrap').classList.toggle('hidden', t !== 'keyword');
    $('ruleHoursWrap').classList.toggle('hidden', t !== 'off_hours');
  });

  function resetAutoRuleForm() {
    state.editingRuleId = null;
    $('ruleName').value = '';
    $('ruleType').value = 'keyword';
    $('ruleSession').value = '*';
    $('ruleKeywords').value = '';
    $('ruleStartHour').value = '22:00';
    $('ruleEndHour').value = '06:00';
    $('ruleReplyText').value = '';
    $('ruleKeywordsWrap').classList.remove('hidden');
    $('ruleHoursWrap').classList.add('hidden');
    $('ruleEditBanner').classList.add('hidden');
    $('ruleEditBanner').textContent = '';
    $('btnCreateRule').textContent = 'Criar Regra';
    $('btnCancelEditRule').classList.add('hidden');
  }

  function startEditAutoRule(ruleId) {
    const r = state.autoRules.find((x) => Number(x.id) === Number(ruleId));
    if (!r) return;
    state.editingRuleId = r.id;
    $('ruleName').value = r.name || '';
    $('ruleType').value = r.rule_type || 'keyword';
    const targetSession = r.session_name || '*';
    const hasOpt = Array.from($('ruleSession').options).some((o) => o.value === targetSession);
    $('ruleSession').value = hasOpt ? targetSession : '*';
    $('ruleKeywords').value = r.trigger_keywords || '';
    $('ruleStartHour').value = r.start_hour || '22:00';
    $('ruleEndHour').value = r.end_hour || '06:00';
    $('ruleReplyText').value = r.reply_text || '';
    $('ruleKeywordsWrap').classList.toggle('hidden', $('ruleType').value !== 'keyword');
    $('ruleHoursWrap').classList.toggle('hidden', $('ruleType').value !== 'off_hours');
    $('ruleEditBanner').textContent = `Editando regra: "${r.name}"`;
    $('ruleEditBanner').classList.remove('hidden');
    $('btnCreateRule').textContent = 'Salvar Alterações';
    $('btnCancelEditRule').classList.remove('hidden');
    renderAutoRules();
    const card = $('autoRulesCard');
    if (card && typeof card.scrollIntoView === 'function') {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    $('ruleName').focus();
  }

  function renderAutoRules() {
    const typeLabels = { welcome: 'Boas-vindas', keyword: 'Palavra-chave', off_hours: 'Fora de horário' };
    $('autoRulesList').innerHTML = state.autoRules.length
      ? state.autoRules
          .map(
            (r) => `
        <div class="rule-card ${r.active ? '' : 'off'} ${Number(state.editingRuleId) === Number(r.id) ? 'is-editing' : ''}">
          <div class="rule-card-head">
            <div class="rule-card-meta">
              <strong>${esc(r.name)}</strong>
              <span class="pill">${typeLabels[r.rule_type] || r.rule_type}</span>
              <span class="pill">${r.session_name === '*' ? 'Todas as contas' : esc(getSessionInfo(r.session_name).label)}</span>
            </div>
            <div class="rule-card-actions">
              <button class="btn secondary sm" data-edit-rule="${r.id}">Editar</button>
              <button class="btn secondary sm" data-toggle-rule="${r.id}" data-active="${!r.active}">${r.active ? 'Ativa' : 'Pausada'}</button>
              <button class="btn danger sm" data-del-rule="${r.id}">Excluir</button>
            </div>
          </div>
          ${r.trigger_keywords ? `<div class="mono mt-8">Gatilhos: ${esc(r.trigger_keywords)}</div>` : ''}
          ${r.rule_type === 'off_hours' ? `<div class="mono mt-8">Horário: ${esc(r.start_hour)} às ${esc(r.end_hour)}</div>` : ''}
          <div class="muted mt-8" style="white-space:pre-wrap">${esc(r.reply_text)}</div>
        </div>
      `
          )
          .join('')
      : '<div class="mono">Nenhuma regra automática configurada.</div>';

    $('autoRulesList').querySelectorAll('[data-edit-rule]').forEach((b) =>
      b.addEventListener('click', () => startEditAutoRule(Number(b.dataset.editRule)))
    );

    $('autoRulesList').querySelectorAll('[data-toggle-rule]').forEach((b) =>
      b.addEventListener('click', async () => {
        const res = await api(`/api/auto-rules/${b.dataset.toggleRule}`, 'PATCH', { active: b.dataset.active === 'true' });
        const idx = state.autoRules.findIndex((x) => x.id === res.autoRule.id);
        if (idx >= 0) state.autoRules[idx] = res.autoRule;
        renderAutoRules();
      })
    );

    $('autoRulesList').querySelectorAll('[data-del-rule]').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = Number(b.dataset.delRule);
        await api(`/api/auto-rules/${id}`, 'DELETE');
        state.autoRules = state.autoRules.filter((x) => x.id !== id);
        if (Number(state.editingRuleId) === id) resetAutoRuleForm();
        renderAutoRules();
      })
    );
  }

  $('btnCancelEditRule').addEventListener('click', () => {
    resetAutoRuleForm();
    renderAutoRules();
  });

  $('btnCreateRule').addEventListener('click', async () => {
    const payload = {
      name: $('ruleName').value.trim(),
      rule_type: $('ruleType').value,
      session_name: $('ruleSession').value,
      trigger_keywords: $('ruleKeywords').value.trim(),
      start_hour: $('ruleStartHour').value.trim(),
      end_hour: $('ruleEndHour').value.trim(),
      reply_text: $('ruleReplyText').value.trim(),
    };
    try {
      if (state.editingRuleId) {
        const res = await api(`/api/auto-rules/${state.editingRuleId}`, 'PATCH', payload);
        const idx = state.autoRules.findIndex((x) => Number(x.id) === Number(res.autoRule.id));
        if (idx >= 0) state.autoRules[idx] = res.autoRule;
        resetAutoRuleForm();
        renderAutoRules();
        toast('Regra automática atualizada!');
      } else {
        const res = await api('/api/auto-rules', 'POST', {
          ...payload,
          set_tag_id: null,
          set_priority: null,
        });
        state.autoRules.push(res.autoRule);
        resetAutoRuleForm();
        renderAutoRules();
        toast('Regra automática criada!');
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  function renderQuickReplies() {
    const canManage = can('can_manage_replies');
    $('quickRepliesList').innerHTML = state.quickReplies.length
      ? state.quickReplies
          .map(
            (r) => `
      <div class="conn-card row-gap" style="justify-content:space-between">
        <div style="min-width:0">
          <strong>${esc(r.shortcut)}</strong> — ${esc(r.title)}
          <div class="mono" style="margin-top:3px;white-space:pre-wrap">${esc(r.content)}</div>
        </div>
        ${
          canManage
            ? `<button class="btn danger sm" data-del-qr="${r.id}">Excluir</button>`
            : `<button class="btn secondary sm" data-copy-qr="${r.id}">Copiar</button>`
        }
      </div>
    `
          )
          .join('')
      : '<div class="mono">Nenhuma resposta rápida cadastrada.</div>';

    if (canManage) {
      $('quickRepliesList').querySelectorAll('[data-del-qr]').forEach((b) =>
        b.addEventListener('click', async () => {
          try {
            await api(`/api/quick-replies/${b.dataset.delQr}`, 'DELETE');
            state.quickReplies = state.quickReplies.filter((r) => r.id !== Number(b.dataset.delQr));
            renderQuickReplies();
          } catch (err) {
            toast(err.message, true);
          }
        })
      );
    } else {
      $('quickRepliesList').querySelectorAll('[data-copy-qr]').forEach((b) =>
        b.addEventListener('click', async () => {
          const qr = state.quickReplies.find((r) => r.id === Number(b.dataset.copyQr));
          if (!qr) return;
          try {
            await navigator.clipboard.writeText(qr.content);
            toast(`Texto de ${qr.shortcut} copiado!`);
          } catch {
            toast('Não foi possível copiar.', true);
          }
        })
      );
    }
  }

  $('btnCreateQR').addEventListener('click', async () => {
    try {
      const res = await api('/api/quick-replies', 'POST', {
        shortcut: $('qrShortcut').value.trim(),
        title: $('qrTitle').value.trim(),
        content: $('qrContent').value.trim(),
      });
      state.quickReplies.push(res.quickReply);
      $('qrShortcut').value = '';
      $('qrTitle').value = '';
      $('qrContent').value = '';
      renderQuickReplies();
      toast('Resposta rápida salva!');
    } catch (err) {
      toast(err.message, true);
    }
  });

  // --- PAINEL MODERNO (LIVE MULTI-WHATSAPP DASHBOARD) ---
  $('btnDashSplit')?.addEventListener('click', () => {
    state.splitMode = true;
    localStorage.setItem('wpp_split_mode', '1');
    switchView('inbox');
    applyInboxLayoutMode();
  });
  $('btnDashAddPhone')?.addEventListener('click', () => switchView('phones'));
  $('btnDashRefresh')?.addEventListener('click', () => loadMetrics(true));

  async function loadMetrics(showToast = false) {
    try {
      const data = await api('/api/metrics');
      const metrics = data.metrics || {};
      if (data.sessions) state.sessions = data.sessions;
      if (data.savedSessions) state.savedSessions = data.savedSessions;
      if (data.sessionConfigs) state.sessionConfigs = data.sessionConfigs;

      const t = metrics.tickets || {};
      const m = metrics.messages || {};
      const now = new Date();
      const hour = now.getHours();
      const greet = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
      $('dashGreeting').textContent = `${greet} — CentralZap 24h`;
      $('dashDate').textContent =
        now.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }) +
        ' • atualizado às ' +
        now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

      const knownNames = getKnownSessionNames();
      const onlineCount = knownNames.filter((n) => getSessionInfo(n).online).length;
      const unreadChats = Number(t.unread_chats || 0);
      const unreadMsgs = Number(t.unread_messages || 0);
      const in24h = Number(m.last24h_inbound ?? m.today_inbound ?? 0);
      const out24h = Number(m.last24h_outbound ?? m.today_outbound ?? 0);
      const total24h = Number(m.last24h_total ?? m.today_total ?? 0);

      // 1. 4 KPIs principais
      $('kpiGrid').innerHTML = `
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Contas Online</span>
            <span class="kpi-icon green">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2.5"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
            </span>
          </div>
          <div class="kpi-value" style="color:var(--wa-green)">${onlineCount} <span style="font-size:15px;color:var(--wa-muted);font-weight:600">/ ${knownNames.length}</span></div>
          <div class="kpi-sub">${onlineCount === knownNames.length && knownNames.length > 0 ? 'Todas as contas operando' : can('can_manage_sessions') ? 'Gerencie na aba Contas' : 'Contas da central'}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Não Lidas</span>
            <span class="kpi-icon amber">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            </span>
          </div>
          <div class="kpi-value" style="color:${unreadChats > 0 ? '#fbbf24' : 'var(--wa-green)'}">${unreadChats}</div>
          <div class="kpi-sub">${unreadMsgs > 0 ? `${unreadMsgs} mensagem${unreadMsgs === 1 ? '' : 's'} pendente${unreadMsgs === 1 ? '' : 's'}` : 'Tudo respondido'}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Mensagens (24h)</span>
            <span class="kpi-icon blue">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
            </span>
          </div>
          <div class="kpi-value">${total24h}</div>
          <div class="kpi-sub">↓ ${in24h} recebidas • ↑ ${out24h} enviadas</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Tempo Médio de Resposta</span>
            <span class="kpi-icon teal">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            </span>
          </div>
          <div class="kpi-value">${fmtDuration(t.avg_first_response_ms)}</div>
          <div class="kpi-sub">${Number(t.total || 0)} conversas • ${Number(m.total || 0)} msgs salvas</div>
        </div>
      `;

      // 2. Live Accounts Cards
      const statsMap = new Map((metrics.bySessionDetailed || []).map((r) => [r.session_name, r]));
      $('dashAccountsGrid').innerHTML = knownNames.length
        ? knownNames
            .map((name) => {
              const info = getSessionInfo(name);
              const st = statsMap.get(name) || {};
              const color = getAccountColor(name);
              const initial = (info.label || name).trim().charAt(0).toUpperCase();
              const badgeCls = info.online ? 'ok' : info.health === 'reconnecting' ? 'warn' : 'err';
              const badgeTxt = info.online ? '● Online' : info.health === 'reconnecting' ? 'Reconectando' : 'Desconectada';
              const devInfo = info.hostDevice?.id ? info.hostDevice.id.split('@')[0] : info.name;

              return `
                <div class="account-dash-card">
                  <div class="acc-head">
                    <div class="acc-title-wrap">
                      <div class="acc-avatar" style="background:${color}22;color:${color};border:1px solid ${color}44">${esc(initial)}</div>
                      <div style="min-width:0">
                        <div class="acc-name">${esc(info.label)}</div>
                        <div class="acc-sub">${esc(devInfo)}</div>
                      </div>
                    </div>
                    <span class="pill ${badgeCls}">${badgeTxt}</span>
                  </div>

                  <div class="acc-stats">
                    <div class="acc-stat">
                      <div class="acc-stat-val ${Number(st.unread_chats || 0) > 0 ? 'green' : ''}">${Number(st.unread_chats || 0)}</div>
                      <div class="acc-stat-lbl">Não lidas</div>
                    </div>
                    <div class="acc-stat">
                      <div class="acc-stat-val">${Number(st.inbound_24h ?? st.inbound_today ?? 0)}</div>
                      <div class="acc-stat-lbl">Recebidas (24h)</div>
                    </div>
                    <div class="acc-stat">
                      <div class="acc-stat-val">${Number(st.outbound_24h ?? st.outbound_today ?? 0)}</div>
                      <div class="acc-stat-lbl">Enviadas (24h)</div>
                    </div>
                  </div>

                  <div class="acc-foot">
                    <span class="mono">${Number(st.chats || 0)} conversas • Auto-Msg ${info.auto_reply_enabled ? 'ON' : 'OFF'}</span>
                    <button class="btn secondary sm" data-dash-open-acc="${esc(name)}">Abrir conversas →</button>
                  </div>
                </div>
              `;
            })
            .join('')
        : `<div class="card empty-hint">${can('can_manage_sessions') ? 'Nenhuma conta conectada ainda. Clique em <strong>+ Conectar Conta</strong> acima.' : 'Nenhuma conta conectada ainda. Aguarde a conexão pelo supervisor.'}</div>`;

      $('dashAccountsGrid').querySelectorAll('[data-dash-open-acc]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.sessionFilter = btn.dataset.dashOpenAcc;
          state.splitMode = false;
          localStorage.setItem('wpp_split_mode', '0');
          switchView('inbox');
          applyInboxLayoutMode();
          refilterTickets();
        });
      });

      // 3. Hourly 24h Chart (exact pixel heights inside 148px container so bars never overflow or collapse)
      const hourly = metrics.hourly24h || [];
      const maxHour = Math.max(1, ...hourly.map((h) => h.total));
      const maxBarPx = 136;
      $('chartHourly24h').innerHTML = hourly
        .map((h, i) => {
          let inPx = 0;
          let outPx = 0;
          if (h.total > 0) {
            const totalPx = Math.max(6, Math.round((h.total / maxHour) * maxBarPx));
            if (h.inbound > 0 && h.outbound > 0) {
              inPx = Math.max(3, Math.round((h.inbound / h.total) * totalPx));
              outPx = Math.max(3, totalPx - inPx);
              if (inPx + outPx > maxBarPx) inPx = maxBarPx - outPx;
            } else if (h.inbound > 0) {
              inPx = totalPx;
            } else {
              outPx = totalPx;
            }
          }
          const showLbl = i % 3 === 0 || i === hourly.length - 1;
          const tip = `${h.hour} — ${h.inbound} recebida(s) • ${h.outbound} enviada(s) (Total: ${h.total})`;
          return `
            <div class="hour-col" title="${esc(tip)}">
              <div class="hour-bars">
                ${outPx ? `<div class="hour-bar-seg out" style="height:${outPx}px"></div>` : ''}
                ${inPx ? `<div class="hour-bar-seg in" style="height:${inPx}px"></div>` : ''}
              </div>
              <span class="hour-lbl">${showLbl ? h.hour : ''}</span>
            </div>
          `;
        })
        .join('');

      // 4. Pending Unread Quick Reply Queue
      const pending = metrics.pendingUnread || [];
      $('dashPendingCount').textContent = `${pending.length} pendente${pending.length === 1 ? '' : 's'}`;
      $('dashPendingList').innerHTML = pending.length
        ? pending
            .map((p) => {
              const color = getAccountColor(p.session_name);
              const bodyTxt = displayBody(p.last_message_text);
              return `
                <div class="pending-item" data-dash-ticket="${p.id}">
                  <div class="avatar">${avatarInnerHtml(p)}</div>
                  <div class="pending-body">
                    <div class="pending-top">
                      <span class="pending-name">${esc(displayContactName(p))}</span>
                      <span class="ticket-time unread">${fmtTime(p.last_message_at)}</span>
                    </div>
                    <div class="pending-sub">
                      <span class="pending-msg">${esc(bodyTxt || 'Clique para abrir')}</span>
                      <span class="account-pill"><i style="background:${color}"></i>${esc(p.session_label || p.session_name)}</span>
                    </div>
                  </div>
                  <span class="unread-badge">${p.unread_count}</span>
                </div>
              `;
            })
            .join('')
        : '<div class="pending-ok"><strong>Tudo respondido!</strong>Nenhuma conversa aguardando resposta no momento.</div>';

      $('dashPendingList').querySelectorAll('[data-dash-ticket]').forEach((el) => {
        el.addEventListener('click', () => {
          const tid = Number(el.dataset.dashTicket);
          const tk = state.allTickets.find((x) => x.id === tid) || pending.find((x) => x.id === tid);
          if (tk) openTicketDirect(tk);
        });
      });

      if (showToast) toast('Painel atualizado!');
    } catch (err) {
      toast(err.message, true);
    }
  }

  // --- GLOBAL PASTE (Ctrl+V print) & SINGLE CHAT DRAG-DROP ---
  async function stageSplitFile(idx, file) {
    const pane = state.splitPanes[idx];
    if (!pane?.ticketId || !file) {
      toast('Selecione uma conversa antes de colar o print.', true);
      return;
    }
    try {
      const base64 = await fileToDataUrl(file);
      const filename = buildPastedFilename(file);
      if (String(file.type || '').startsWith('image/')) {
        pane.pendingPaste = {
          base64,
          filename,
          sizeKb: Math.max(1, Math.round((file.size || base64.length * 0.75) / 1024)),
        };
        const box = document.getElementById(`splitPaste${idx}`);
        const img = document.getElementById(`splitPasteImg${idx}`);
        const nm = document.getElementById(`splitPasteName${idx}`);
        if (img) img.src = pane.pendingPaste.base64;
        if (nm) nm.textContent = `${pane.pendingPaste.filename} (${pane.pendingPaste.sizeKb} KB)`;
        if (box) box.classList.remove('hidden');
        document.getElementById(`splitInput${idx}`)?.focus();
        return;
      }
      const inp = document.getElementById(`splitInput${idx}`);
      await api(`/api/tickets/${pane.ticketId}/send-file`, 'POST', {
        base64,
        filename,
        caption: inp ? inp.value.trim() : '',
      });
      if (inp) inp.value = '';
      toast(`Arquivo "${filename}" enviado!`);
    } catch (err) {
      toast(err.message, true);
    }
  }

  document.addEventListener('paste', async (e) => {
    if (!state.user || !$('view-inbox')?.classList.contains('active')) return;
    if (
      !$('newChatModal')?.classList.contains('hidden') ||
      !$('editPhoneModal')?.classList.contains('hidden') ||
      !$('forwardModal')?.classList.contains('hidden') ||
      !$('pinModal')?.classList.contains('hidden') ||
      !$('copilotModal')?.classList.contains('hidden') ||
      !$('aiResultModal')?.classList.contains('hidden') ||
      !$('updateModal')?.classList.contains('hidden') ||
      !$('accountModal')?.classList.contains('hidden')
    ) return;

    const file = extractPastedFile(e.clipboardData);
    if (!file) return; // Plain text paste behaves normally

    e.preventDefault();
    if (state.splitMode) {
      const activeEl = document.activeElement;
      let targetIdx = state.activeSplitIdx;
      if (activeEl?.closest?.('#splitPane0')) targetIdx = 0;
      else if (activeEl?.closest?.('#splitPane1')) targetIdx = 1;
      if (!state.splitPanes[targetIdx]?.ticketId) {
        const other = targetIdx === 0 ? 1 : 0;
        if (state.splitPanes[other]?.ticketId) targetIdx = other;
      }
      await stageSplitFile(targetIdx, file);
    } else {
      await stageSingleFile(file);
    }
  });

  const singleChatCol = document.querySelector('#singleInboxWrap .col-chat');
  if (singleChatCol) {
    singleChatCol.addEventListener('dragover', (e) => {
      if (state.activeTicketId && e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        singleChatCol.classList.add('drag-active');
      }
    });
    singleChatCol.addEventListener('dragleave', (e) => {
      if (e.target === singleChatCol) singleChatCol.classList.remove('drag-active');
    });
    singleChatCol.addEventListener('drop', async (e) => {
      e.preventDefault();
      singleChatCol.classList.remove('drag-active');
      const file = e.dataTransfer?.files?.[0];
      if (file) await stageSingleFile(file);
    });
  }

  // --- WHATSAPP-STYLE EMOJI PICKER (OFFLINE + BUSCA PT-BR + RECENTES) ---
  const EMOJI_CATEGORIES = [
    {
      id: 'recent',
      icon: '🕒',
      label: 'Recentes',
      items: [],
    },
    {
      id: 'faces',
      icon: '😀',
      label: 'Rostos e Emoções',
      items: [
        ['😀', 'sorriso feliz'], ['😃', 'alegre sorriso'], ['😄', 'riso feliz'], ['😁', 'dentes sorriso'],
        ['😆', 'gargalhada riso'], ['😅', 'suor alivio riso'], ['😂', 'chorando rir riso kkk'], ['🤣', 'rolando rir kkk'],
        ['😊', 'sorriso timido simpatico'], ['😇', 'anjo santo'], ['🙂', 'leve sorriso ok'], ['😉', 'piscada'],
        ['😌', 'alivio calma paz'], ['😍', 'apaixonado amor coracao'], ['🥰', 'carinho amor coracoes'], ['😘', 'beijo amor'],
        ['😋', 'gostoso delicia'], ['😛', 'lingua brincadeira'], ['😜', 'piscada lingua'], ['🤪', 'louco doido'],
        ['🤨', 'desconfiado duvida'], ['🧐', 'analise lupa'], ['🤓', 'nerd oculos'], ['😎', 'oculos legal top'],
        ['🤩', 'estrela uau incrivel'], ['🥳', 'festa parabens'], ['😏', 'malicioso'], ['😒', 'chateado tedio'],
        ['😞', 'triste decepcao'], ['😔', 'pensativo triste'], ['😟', 'preocupado'], ['😕', 'confuso'],
        ['🙁', 'triste'], ['😣', 'esforco'], ['😖', 'frustrado'], ['😫', 'cansado'],
        ['😩', 'exausto cansado'], ['🥺', 'por favor pidao'], ['😢', 'choro lagrima triste'], ['😭', 'chorando muito'],
        ['😤', 'bravo bufando'], ['😠', 'raiva bravo'], ['😡', 'furioso raiva'], ['🤬', 'palavrao raiva'],
        ['🤯', 'mente explodindo choque'], ['😳', 'vergonha corado'], ['🥵', 'calor quente'], ['🥶', 'frio gelado'],
        ['😱', 'susto medo choque'], ['😨', 'medo'], ['😰', 'ansioso suor'], ['😥', 'alivio triste'],
        ['🤗', 'abraco carinho'], ['🤔', 'pensando duvida'], ['🤭', 'ops risadinha'], ['🤫', 'silencio segredo'],
        ['🤥', 'mentira'], ['😶', 'sem palavras'], ['😐', 'neutro'], ['😑', 'sem expressao'],
        ['😬', 'tenso eita'], ['🙄', 'revirando olhos'], ['😯', 'surpreso'], ['😮', 'uau surpresa'],
        ['😲', 'chocado'], ['🥱', 'sono bocejo'], ['😴', 'dormindo sono'], ['🤤', 'babando'],
        ['🤒', 'doente febre'], ['🤕', 'machucado'], ['🤢', 'enjoo'], ['🤧', 'espirro gripe'],
        ['😵', 'tonto'], ['🤠', 'cowboy'], ['🤡', 'palhaco'], ['💩', 'coco'],
      ],
    },
    {
      id: 'gestures',
      icon: '👍',
      label: 'Gestos e Pessoas',
      items: [
        ['👍', 'joia ok positivo sim beleza'], ['👎', 'nao negativo ruim'], ['👌', 'ok perfeito certo'], ['✌️', 'paz vitoria'],
        ['🤞', 'dedos cruzados sorte'], ['🤟', 'amor rock'], ['🤙', 'shaka beleza'], ['👋', 'oi ola tchau aceno'],
        ['🤚', 'pare mao'], ['✋', 'mao pare'], ['🖐️', 'mao cinco'], ['👏', 'palmas parabens aplausos'],
        ['🙌', 'viva comemoracao gracas'], ['👐', 'maos abertas'], ['🤲', 'maos juntas'], ['🤝', 'acordo fechado parceria'],
        ['🙏', 'obrigado amem por favor grato'], ['✍️', 'escrevendo anotando'], ['💪', 'forca foco forte'], ['☝️', 'atencao um'],
        ['👆', 'cima acima'], ['👇', 'baixo abaixo'], ['👈', 'esquerda'], ['👉', 'direita'],
        ['🫶', 'coracao maos amor'], ['👀', 'olhos vendo observando'], ['👁️', 'olho'], ['🧠', 'cerebro ideia'],
        ['🗣️', 'falando aviso'], ['👤', 'pessoa usuario contato'], ['👥', 'grupo pessoas equipe'], ['👮', 'seguranca portaria guarda'],
        ['👷', 'prestador obra tecnico'], ['🧑‍🔧', 'manutencao tecnico'], ['🏃', 'correndo rapido'], ['🚶', 'visitante andando'],
      ],
    },
    {
      id: 'symbols',
      icon: '❤️',
      label: 'Corações e Símbolos',
      items: [
        ['❤️', 'coracao amor vermelho'], ['🧡', 'coracao laranja'], ['💛', 'coracao amarelo'], ['💚', 'coracao verde whatsapp'],
        ['💙', 'coracao azul'], ['💜', 'coracao roxo'], ['🖤', 'coracao preto'], ['🤍', 'coracao branco'],
        ['💔', 'coracao partido'], ['❤️‍🔥', 'coracao fogo'], ['💯', 'cem perfeito 100'], ['🔥', 'fogo top quente'],
        ['✨', 'brilho especial novo'], ['⭐', 'estrela destaque'], ['🌟', 'estrela brilho'], ['⚡', 'raio rapido energia'],
        ['💥', 'explosao impacto'], ['✅', 'ok confirmado check verde feito'], ['☑️', 'marcado check'], ['✔️', 'certo ok'],
        ['❌', 'erro cancelar nao x'], ['⛔', 'proibido bloqueado'], ['🚫', 'proibido nao'], ['⚠️', 'atencao alerta aviso'],
        ['🚨', 'emergencia sirene urgente alerta'], ['❗', 'exclamacao importante'], ['❓', 'duvida pergunta'], ['ℹ️', 'informacao info'],
        ['🔴', 'vermelho offline'], ['🟡', 'amarelo atencao'], ['🟢', 'verde online'], ['🔵', 'azul'],
        ['➡️', 'seta direita'], ['⬅️', 'seta esquerda'], ['⬆️', 'seta cima'], ['⬇️', 'seta baixo'],
        ['🔄', 'atualizar sincronizar'], ['📌', 'fixar importante'], ['📍', 'localizacao endereco'], ['🔔', 'sino notificacao alerta'],
      ],
    },
    {
      id: 'work',
      icon: '🏢',
      label: 'Portaria, Casa e Trabalho',
      items: [
        ['🏠', 'casa residencia'], ['🏡', 'casa jardim'], ['🏢', 'predio condominio escritorio'], ['🏬', 'comercio'],
        ['🚪', 'porta entrada portao'], ['🔑', 'chave acesso liberar'], ['🔐', 'cadeado chave seguranca'], ['🔒', 'trancado fechado'],
        ['🔓', 'aberto liberado'], ['🛡️', 'escudo seguranca protecao'], ['📦', 'pacote entrega encomenda'], ['📬', 'correspondencia carta entrega'],
        ['🚚', 'caminhao entrega frete'], ['🛵', 'moto entregador ifood delivery'], ['🚗', 'carro veiculo garagem'], ['🚙', 'carro suv'],
        ['🚕', 'taxi uber'], ['🚲', 'bicicleta'], ['🅿️', 'estacionamento vaga garagem'], ['📷', 'camera foto'],
        ['📹', 'video camera'], ['📞', 'telefone ligacao interfone'], ['📱', 'celular whatsapp'], ['💻', 'computador notebook'],
        ['🖨️', 'impressora'], ['📄', 'documento arquivo pdf'], ['📋', 'lista protocolo chamado'], ['📝', 'anotacao recado'],
        ['📅', 'calendario data agenda'], ['⏰', 'alarme horario hora'], ['🕒', 'relogio hora tempo'], ['⌛', 'aguarde esperando'],
        ['💰', 'dinheiro valor'], ['💳', 'cartao pagamento'], ['🔧', 'ferramenta manutencao'], ['🧹', 'limpeza'],
      ],
    },
    {
      id: 'extras',
      icon: '🎉',
      label: 'Festa, Café e Natureza',
      items: [
        ['🎉', 'festa parabens confete'], ['🎊', 'comemoracao'], ['🎂', 'bolo aniversario'], ['🎁', 'presente'],
        ['🏆', 'trofeu campeao'], ['🥇', 'primeiro medalha'], ['☕', 'cafe bom dia'], ['🍽️', 'almoco jantar'],
        ['🍕', 'pizza delivery'], ['🍔', 'lanche hamburguer'], ['🍺', 'cerveja'], ['🥂', 'brinde'],
        ['☀️', 'sol bom dia'], ['🌤️', 'dia nublado'], ['🌙', 'lua boa noite'], ['🌧️', 'chuva'],
        ['🌈', 'arco iris'], ['🌹', 'rosa flor'], ['🌻', 'girassol'], ['🍀', 'trevo sorte'],
        ['🐶', 'cachorro pet'], ['🐱', 'gato pet'], ['🇧🇷', 'brasil bandeira'], ['🎵', 'musica audio'],
      ],
    },
  ];

  const emojiState = {
    open: false,
    anchorBtn: null,
    targetInput: null,
    activeCat: 'faces',
    recents: (() => {
      try {
        const parsed = JSON.parse(localStorage.getItem('wpp_recent_emojis') || '[]');
        return Array.isArray(parsed) && parsed.length ? parsed : ['👍', '😊', '🙏', '✅', '😂', '❤️', '👋', '👌'];
      } catch {
        return ['👍', '😊', '🙏', '✅', '😂', '❤️', '👋', '👌'];
      }
    })(),
  };

  function pushRecentEmoji(emoji) {
    emojiState.recents = [emoji, ...emojiState.recents.filter((e) => e !== emoji)].slice(0, 24);
    try {
      localStorage.setItem('wpp_recent_emojis', JSON.stringify(emojiState.recents));
    } catch {}
  }

  function insertEmojiAtCursor(inputEl, emoji) {
    if (!inputEl) return;
    const start = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : inputEl.value.length;
    const end = typeof inputEl.selectionEnd === 'number' ? inputEl.selectionEnd : inputEl.value.length;
    inputEl.value = inputEl.value.slice(0, start) + emoji + inputEl.value.slice(end);
    autoResizeComposer(inputEl);
    const nextPos = start + emoji.length;
    inputEl.focus();
    try {
      inputEl.setSelectionRange(nextPos, nextPos);
    } catch {}
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    pushRecentEmoji(emoji);
  }

  function renderEmojiPicker() {
    const tabsEl = $('emojiTabs');
    const gridEl = $('emojiGrid');
    const q = ($('emojiSearch')?.value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    if (tabsEl) {
      tabsEl.innerHTML = EMOJI_CATEGORIES.map(
        (c) =>
          `<button type="button" class="emoji-tab ${!q && emojiState.activeCat === c.id ? 'active' : ''}" data-ecat="${c.id}" title="${esc(c.label)}">${c.icon}</button>`
      ).join('');
      tabsEl.querySelectorAll('[data-ecat]').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          emojiState.activeCat = b.dataset.ecat;
          if ($('emojiSearch')) $('emojiSearch').value = '';
          renderEmojiPicker();
        });
      });
    }

    if (!gridEl) return;
    if (q) {
      const found = [];
      const seen = new Set();
      for (const cat of EMOJI_CATEGORIES) {
        if (cat.id === 'recent') continue;
        for (const [em, kw] of cat.items) {
          if (seen.has(em)) continue;
          const normKw = kw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          if (em.includes(q) || normKw.includes(q)) {
            seen.add(em);
            found.push([em, kw]);
          }
        }
      }
      gridEl.innerHTML = found.length
        ? `<div class="emoji-cat-title">Resultados (${found.length})</div>` +
          found.map(([em, kw]) => `<button type="button" class="emoji-cell" data-em="${em}" title="${esc(kw)}">${em}</button>`).join('')
        : '<div class="emoji-empty">Nenhum emoji encontrado para essa busca.</div>';
    } else if (emojiState.activeCat === 'recent') {
      gridEl.innerHTML =
        `<div class="emoji-cat-title">Usados recentemente</div>` +
        emojiState.recents.map((em) => `<button type="button" class="emoji-cell" data-em="${em}">${em}</button>`).join('');
    } else {
      const cat = EMOJI_CATEGORIES.find((c) => c.id === emojiState.activeCat) || EMOJI_CATEGORIES[1];
      gridEl.innerHTML =
        `<div class="emoji-cat-title">${esc(cat.label)}</div>` +
        cat.items.map(([em, kw]) => `<button type="button" class="emoji-cell" data-em="${em}" title="${esc(kw)}">${em}</button>`).join('');
    }

    gridEl.querySelectorAll('[data-em]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        insertEmojiAtCursor(emojiState.targetInput, btn.dataset.em);
        if (emojiState.activeCat === 'recent') renderEmojiPicker();
      });
    });
  }

  function closeEmojiPicker() {
    $('emojiPicker')?.classList.add('hidden');
    emojiState.open = false;
    emojiState.anchorBtn = null;
  }

  function toggleEmojiPicker(anchorBtn, inputEl) {
    const picker = $('emojiPicker');
    if (!picker) return;
    if (emojiState.open && emojiState.anchorBtn === anchorBtn) {
      closeEmojiPicker();
      return;
    }
    closeMsgContextMenu();
    emojiState.open = true;
    emojiState.anchorBtn = anchorBtn;
    emojiState.targetInput = inputEl;
    if ($('emojiSearch')) $('emojiSearch').value = '';
    renderEmojiPicker();
    picker.classList.remove('hidden');

    const rect = anchorBtn.getBoundingClientRect();
    const pw = picker.offsetWidth || 332;
    const ph = picker.offsetHeight || 315;
    const left = Math.max(10, Math.min(rect.left, window.innerWidth - pw - 10));
    const top = Math.max(10, rect.top - ph - 8);
    picker.style.left = `${left}px`;
    picker.style.top = `${top}px`;
  }

  $('emojiPicker')?.addEventListener('click', (e) => e.stopPropagation());
  $('btnEmoji')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleEmojiPicker(e.currentTarget, $('chatInput'));
  });
  $('emojiSearch')?.addEventListener('input', renderEmojiPicker);

  document.addEventListener('click', (e) => {
    if (emojiState.open && !e.target.closest('#emojiPicker') && !e.target.closest('#btnEmoji') && !e.target.closest('[id^="splitEmoji"]')) {
      closeEmojiPicker();
    }
  });
  // --- AUDITORIA DE MENSAGENS E OPERADORES (SUPERVISOR) ---
  function getAuditQueryParams() {
    const params = new URLSearchParams();
    params.set('action', $('auditAction')?.value || 'deletions');
    const actor = $('auditActor')?.value || '';
    if (actor) params.set('actorUserId', actor);
    const sess = $('auditSession')?.value || 'all';
    if (sess && sess !== 'all') params.set('sessionName', sess);
    const search = ($('auditSearch')?.value || '').trim();
    if (search) params.set('search', search);
    params.set('days', $('auditDays')?.value ?? '30');
    return params;
  }

  function auditActionMeta(action) {
    switch (action) {
      case 'message_delete_everyone':
        return { label: 'Apagou para todos', pillCls: '', entryCls: 'scope-everyone' };
      case 'message_delete_me':
        return { label: 'Apagou para mim', pillCls: 'me', entryCls: 'scope-me' };
      case 'message_revoked_remote':
        return { label: 'Apagada no WhatsApp', pillCls: 'remote', entryCls: 'scope-remote' };
      case 'user_create':
        return { label: 'Criou usuário', pillCls: 'system', entryCls: 'scope-system' };
      case 'user_update':
        return { label: 'Editou privilégios', pillCls: 'system', entryCls: 'scope-system' };
      case 'user_delete':
        return { label: 'Removeu usuário', pillCls: 'system', entryCls: 'scope-system' };
      case 'password_change':
        return { label: 'Alterou senha', pillCls: 'system', entryCls: 'scope-system' };
      case 'session_delete':
        return { label: 'Excluiu conta', pillCls: 'system', entryCls: 'scope-system' };
      case 'session_logout':
        return { label: 'Deslogou conta', pillCls: 'system', entryCls: 'scope-system' };
      case 'pin_create':
        return { label: 'Salvou no topo', pillCls: 'me', entryCls: 'scope-me' };
      case 'pin_append':
        return { label: 'Adicionou ao balão', pillCls: 'me', entryCls: 'scope-me' };
      case 'pin_resolve':
        return { label: 'Concluiu balão', pillCls: 'system', entryCls: 'scope-system' };
      case 'pin_reopen':
        return { label: 'Reabriu balão', pillCls: 'me', entryCls: 'scope-me' };
      case 'pin_delete':
        return { label: 'Removeu balão', pillCls: 'system', entryCls: 'scope-system' };
      case 'system_update':
        return { label: 'Atualizou sistema', pillCls: 'system', entryCls: 'scope-system' };
      case 'auth_login_failed':
        return { label: 'Login inválido', pillCls: 'everyone', entryCls: 'scope-everyone' };
      case 'auth_bruteforce_blocked':
        return { label: 'Bloqueio brute-force', pillCls: 'everyone', entryCls: 'scope-everyone' };
      case 'security_access_denied':
        return { label: 'Acesso negado', pillCls: 'everyone', entryCls: 'scope-everyone' };
      case 'security_origin_blocked':
        return { label: 'CSRF/CORS bloqueado', pillCls: 'everyone', entryCls: 'scope-everyone' };
      case 'security_upload_blocked':
        return { label: 'Upload bloqueado', pillCls: 'everyone', entryCls: 'scope-everyone' };
      case 'backup_manual':
        return { label: 'Backup manual', pillCls: 'system', entryCls: 'scope-system' };
      case 'balloon_create':
        return { label: 'Criou balão de fila', pillCls: 'me', entryCls: 'scope-me' };
      case 'balloon_delete':
        return { label: 'Removeu balão de fila', pillCls: 'system', entryCls: 'scope-system' };
      case 'balloon_add_msg':
        return { label: 'Enviou msg p/ balão', pillCls: 'me', entryCls: 'scope-me' };
      default:
        return { label: action || 'Evento', pillCls: 'system', entryCls: 'scope-system' };
    }
  }

  function renderAuditLogs() {
    const st = state.auditStats || {};
    const top = st.topActor;

    if ($('auditKpiGrid')) {
      $('auditKpiGrid').innerHTML = `
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Apagadas (24h)</span>
            <span class="kpi-icon rose">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
            </span>
          </div>
          <div class="kpi-value" style="color:${Number(st.deletions_24h || 0) > 0 ? '#fb7185' : 'var(--wa-green)'}">${Number(st.deletions_24h || 0)}</div>
          <div class="kpi-sub">${Number(st.total_deletions || 0)} exclusões no histórico</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Apagadas para Todos</span>
            <span class="kpi-icon amber">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
            </span>
          </div>
          <div class="kpi-value" style="color:#fbbf24">${Number(st.deleted_everyone || 0)}</div>
          <div class="kpi-sub">Removidas para o cliente também</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Apagadas para Mim / Celular</span>
            <span class="kpi-icon blue">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
            </span>
          </div>
          <div class="kpi-value">${Number(st.deleted_me || 0)} <span style="font-size:14px;color:var(--wa-muted);font-weight:600">/ ${Number(st.revoked_remote || 0)} rem.</span></div>
          <div class="kpi-sub">Locais no painel vs no WhatsApp</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Maior Volume de Exclusões</span>
            <span class="kpi-icon purple">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            </span>
          </div>
          <div class="kpi-value" style="font-size:18px;line-height:1.25">${top ? esc(top.actor_name) : '—'}</div>
          <div class="kpi-sub">${top ? `${top.count} mensagem${top.count === 1 ? '' : 's'} apagada${top.count === 1 ? '' : 's'}` : 'Nenhuma exclusão registrada'}</div>
        </div>
      `;
    }

    const listEl = $('auditList');
    const logs = state.auditLogs || [];
    if ($('auditCountBadge')) {
      $('auditCountBadge').textContent = `${logs.length} registro${logs.length === 1 ? '' : 's'}`;
    }
    if (!listEl) return;

    if (!logs.length) {
      listEl.innerHTML = '<div class="empty-hint">Nenhum registro de auditoria encontrado para os filtros selecionados.</div>';
      return;
    }

    listEl.innerHTML = logs
      .map((r) => {
        const meta = auditActionMeta(r.action);
        const isDeletion = ['message_delete_everyone', 'message_delete_me', 'message_revoked_remote'].includes(r.action);
        const accColor = getAccountColor(r.session_name);
        const roleBadge =
          r.actor_role === 'admin'
            ? '<span class="role-pill supervisor">Supervisor</span>'
            : r.actor_role === 'operator'
              ? '<span class="role-pill operator">Operador</span>'
              : r.actor_role === 'device'
                ? '<span class="pill warn">Aparelho</span>'
                : r.actor_role === 'contact'
                  ? '<span class="pill">Contato</span>'
                  : '';

        const mediaHtml = r.original_media_url
          ? buildMediaHtml({
              media_url: r.original_media_url,
              media_mime: r.original_media_mime,
              media_filename: r.original_media_filename,
              type: r.message_type,
            })
          : '';

        const contactDisplay = r.contact_name || r.contact_phone || '';
        const origSender = r.original_from_me
          ? r.original_sender_name
            ? `Enviada por: ${r.original_sender_name}`
            : 'Mensagem enviada pela central'
          : contactDisplay
            ? `Enviada pelo contato: ${contactDisplay}`
            : '';

        return `
          <div class="audit-entry ${meta.entryCls}">
            <div class="audit-entry-head">
              <div class="audit-entry-who">
                <span class="audit-action-pill ${meta.pillCls}">${esc(meta.label)}</span>
                <span class="audit-actor-name">${esc(r.actor_name || 'Sistema')}</span>
                ${roleBadge}
                ${r.actor_email ? `<span class="mono">${esc(r.actor_email)}</span>` : ''}
              </div>
              <span class="audit-time">${esc(fmtDateTime(r.created_at))}</span>
            </div>

            ${
              isDeletion
                ? `<div class="audit-meta-row">
                    ${r.session_name ? `<span class="account-pill"><i style="background:${accColor}"></i>${esc(r.session_label || r.session_name)}</span>` : ''}
                    ${contactDisplay ? `<span>Conversa: <strong>${esc(contactDisplay)}</strong>${r.contact_phone && r.contact_phone !== contactDisplay ? ` (${esc(r.contact_phone)})` : ''}</span>` : ''}
                    ${origSender ? `<span>• ${esc(origSender)}</span>` : ''}
                    ${r.original_timestamp ? `<span>• Original de ${esc(fmtDateTimeShort(r.original_timestamp))}</span>` : ''}
                  </div>`
                : ''
            }

            <div class="audit-content-box">
              <div class="audit-content-text">${esc(r.original_body || (r.original_media_url ? '[Mídia preservada abaixo]' : '(sem conteúdo de texto)'))}</div>
              ${mediaHtml}
            </div>

            <div class="audit-entry-foot">
              <span class="mono">${r.wa_id ? `ID WhatsApp: ${esc(String(r.wa_id).slice(-22))}` : `Registro #${r.id}`}</span>
              <div class="row-gap">
                ${r.ticket_id ? `<button type="button" class="btn secondary sm" data-audit-ticket="${r.ticket_id}">Abrir conversa →</button>` : ''}
                ${isAdmin() ? `<button type="button" class="btn danger sm" data-audit-del="${r.id}" title="Excluir definitivamente este registro da auditoria${isDeletion ? ' e remover o balão apagado do chat' : ''}">🗑️ Excluir</button>` : ''}
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-audit-ticket]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = Number(btn.dataset.auditTicket);
        const tk = state.allTickets.find((x) => x.id === tid);
        if (tk) openTicketDirect(tk);
        else toast('Conversa não está carregada na lista atual.', true);
      });
    });

    listEl.querySelectorAll('[data-audit-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.auditDel);
        if (
          !confirm(
            'Confirmar exclusão definitiva deste registro da auditoria?\n\nSe for uma mensagem apagada, o conteúdo e a mídia preservados também serão removidos permanentemente da auditoria e do chat.'
          )
        ) {
          return;
        }
        btn.disabled = true;
        try {
          await api(`/api/audit-logs/${id}?purgeChat=true`, 'DELETE');
          toast('Registro excluído definitivamente da auditoria!');
          await loadAuditLogs();
        } catch (err) {
          btn.disabled = false;
          toast(err.message, true);
        }
      });
    });
  }

  async function loadAuditLogs(showToast = false) {
    if (!can('can_view_audit')) return;
    try {
      const params = getAuditQueryParams();
      const data = await api(`/api/audit-logs?${params.toString()}`);
      state.auditLogs = data.logs || [];
      state.auditStats = data.stats || {};

      // Populate filter dropdowns preserving current selection
      const actorSel = $('auditActor');
      if (actorSel && Array.isArray(data.users)) {
        const cur = actorSel.value;
        actorSel.innerHTML =
          '<option value="">Todos os usuários</option>' +
          data.users.map((u) => `<option value="${u.id}">${esc(u.name)} (${u.role === 'admin' ? 'Supervisor' : 'Operador'})</option>`).join('');
        actorSel.value = cur;
      }
      const sessSel = $('auditSession');
      if (sessSel && Array.isArray(data.sessions)) {
        const cur = sessSel.value;
        sessSel.innerHTML =
          '<option value="all">Todas as contas</option>' +
          data.sessions.map((s) => `<option value="${esc(s.session_name)}">${esc(s.label || s.session_name)}</option>`).join('');
        sessSel.value = cur;
      }

      renderAuditLogs();
      if (showToast) toast('Auditoria atualizada!');
    } catch (err) {
      toast(err.message, true);
    }
  }

  let auditSearchTimer = null;
  $('auditSearch')?.addEventListener('input', () => {
    clearTimeout(auditSearchTimer);
    auditSearchTimer = setTimeout(() => loadAuditLogs(), 250);
  });
  $('auditAction')?.addEventListener('change', () => loadAuditLogs());
  $('auditActor')?.addEventListener('change', () => loadAuditLogs());
  $('auditSession')?.addEventListener('change', () => loadAuditLogs());
  $('auditDays')?.addEventListener('change', () => loadAuditLogs());
  $('btnAuditRefresh')?.addEventListener('click', () => loadAuditLogs(true));
  $('btnAuditExport')?.addEventListener('click', async () => {
    if (!can('can_view_audit')) return;
    try {
      const params = getAuditQueryParams();
      const res = await fetch(`/api/audit-logs/export?${params.toString()}`, { credentials: 'same-origin' });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Falha ao exportar CSV.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `auditoria-centralzap-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('Relatório CSV exportado!');
    } catch (err) {
      toast(err.message, true);
    }
  });

  // --- MINHA CONTA, TROCAR SENHA & GERENCIAR USUÁRIOS / PRIVILÉGIOS ---
  const PERM_SUMMARY_MAP = [
    ['can_delete_messages', 'Apagar'],
    ['can_forward_messages', 'Encaminhar'],
    ['can_start_chat', 'Nova conversa'],
    ['can_view_dashboard', 'Painel'],
    ['can_manage_sessions', 'Contas'],
    ['can_manage_replies', 'Respostas'],
    ['can_view_audit', 'Auditoria'],
    ['can_resolve_pins', 'Concluir plantão'],
  ];

  function summarizeUserPerms(u) {
    if (u.role === 'admin') return 'Acesso total (Contas, Usuários, Respostas e Auditoria)';
    const p = u.permissions || {};
    const on = PERM_SUMMARY_MAP.filter(([k]) => Boolean(p[k])).map(([, lbl]) => lbl);
    const off = PERM_SUMMARY_MAP.filter(([k]) => !p[k]).map(([, lbl]) => lbl);
    const parts = [];
    if (on.length) parts.push(`Liberado: ${on.join(', ')}`);
    if (off.length) parts.push(`Bloqueado: ${off.join(', ')}`);
    return parts.join(' • ');
  }

  function syncEditUserPermInputs() {
    const isSup = $('euRole')?.value === 'admin';
    $('euPermsHint')?.classList.toggle('hidden', !isSup);
    const euCondo = $('euCondo');
    if (euCondo) {
      euCondo.disabled = isSup;
      if (isSup) euCondo.value = '';
    }
    $('euCondoWrap')?.classList.toggle('hidden', isSup);
    const checkboxes = [
      $('euPermDelete'),
      $('euPermForward'),
      $('euPermStartChat'),
      $('euPermDashboard'),
      $('euPermSessions'),
      $('euPermReplies'),
      $('euPermAudit'),
      $('euPermResolvePins'),
    ];
    checkboxes.forEach((cb) => {
      if (!cb) return;
      if (isSup) cb.checked = true;
      cb.disabled = isSup;
      cb.closest('.perm-item')?.classList.toggle('is-disabled', isSup);
    });
  }

  function populateCondoSelect(selEl, selectedId = null) {
    if (!selEl) return;
    const opts = ['<option value="">Central completa (todos os condomínios)</option>'];
    for (const c of state.condos || []) {
      const sel = selectedId && Number(selectedId) === Number(c.id) ? ' selected' : '';
      opts.push(`<option value="${Number(c.id)}"${sel}>${esc(c.name)}</option>`);
    }
    selEl.innerHTML = opts.join('');
  }

  function openEditUserModal(userId) {
    const u = state.users.find((x) => x.id === Number(userId));
    if (!u) return;
    const isSelf = Boolean(state.user && u.id === state.user.id);
    state.editingUserId = u.id;

    $('euSubtitle').textContent = `ID #${u.id} • ${u.email}${isSelf ? ' (sua conta)' : ''}`;
    $('euName').value = u.name || '';
    $('euEmail').value = u.email || '';
    $('euRole').value = u.role === 'admin' ? 'admin' : 'operator';
    $('euRole').disabled = isSelf;
    $('euActive').checked = u.active !== false;
    $('euActive').disabled = isSelf;
    $('euNewPass').value = '';
    populateCondoSelect($('euCondo'), u.role === 'admin' ? null : u.condo_id);

    const p = u.permissions || {};
    $('euPermDelete').checked = p.can_delete_messages !== false;
    $('euPermForward').checked = p.can_forward_messages !== false;
    $('euPermStartChat').checked = p.can_start_chat !== false;
    $('euPermDashboard').checked = p.can_view_dashboard !== false;
    $('euPermSessions').checked = Boolean(p.can_manage_sessions);
    $('euPermReplies').checked = Boolean(p.can_manage_replies);
    $('euPermAudit').checked = Boolean(p.can_view_audit);
    $('euPermResolvePins').checked = p.can_resolve_pins !== false;

    syncEditUserPermInputs();
    $('editUserModal')?.classList.remove('hidden');
  }

  function closeEditUserModal() {
    state.editingUserId = null;
    $('editUserModal')?.classList.add('hidden');
  }

  $('euRole')?.addEventListener('change', syncEditUserPermInputs);
  $('btnCloseEditUser')?.addEventListener('click', closeEditUserModal);
  $('btnCancelEditUser')?.addEventListener('click', closeEditUserModal);
  $('editUserModal')?.addEventListener('click', (e) => {
    if (e.target === $('editUserModal')) closeEditUserModal();
  });

  $('btnSaveEditUser')?.addEventListener('click', async () => {
    if (!state.editingUserId) return;
    const role = $('euRole').value === 'admin' ? 'admin' : 'operator';
    const password = $('euNewPass').value;
    if (password && password.length < 8) {
      return toast('A nova senha deve ter pelo menos 8 caracteres.', true);
    }
    const condo_id = role === 'admin' ? null : ($('euCondo')?.value ? Number($('euCondo').value) : null);
    const payload = {
      name: $('euName').value.trim(),
      username: $('euEmail').value.trim(),
      role,
      condo_id,
      active: $('euActive').checked,
      permissions: {
        can_delete_messages: $('euPermDelete').checked,
        can_forward_messages: $('euPermForward').checked,
        can_start_chat: $('euPermStartChat').checked,
        can_view_dashboard: $('euPermDashboard').checked,
        can_manage_sessions: $('euPermSessions').checked,
        can_manage_replies: $('euPermReplies').checked,
        can_view_audit: $('euPermAudit').checked,
        can_resolve_pins: $('euPermResolvePins').checked,
      },
    };
    if (password) payload.password = password;

    try {
      const res = await api(`/api/users/${state.editingUserId}`, 'PATCH', payload);
      const idx = state.users.findIndex((x) => x.id === res.user.id);
      if (idx >= 0) state.users[idx] = res.user;
      if (state.user && res.user.id === state.user.id) {
        state.user = res.user;
        applyRoleUI();
        $('accountProfileMeta').textContent = `${state.user.name} (${state.user.email}) • ${state.user.role === 'admin' ? 'Supervisor' : 'Operador'}`;
      }
      renderAccountUsers();
      closeEditUserModal();
      toast(`Privilégios de "${res.user.name}" atualizados!`);
    } catch (err) {
      toast(err.message, true);
    }
  });

  function renderAccountUsers() {
    const listEl = $('accountUsersList');
    if (!listEl) return;
    listEl.innerHTML = state.users.length
      ? state.users
          .map((u) => {
            const isSelf = Boolean(state.user && u.id === state.user.id);
            const inactive = u.active === false;
            return `
        <div class="user-row">
          <div style="min-width:0;flex:1">
            <div class="user-row-name">
              ${esc(u.name)}
              <span class="pill ${u.role === 'admin' ? 'ok' : ''}">${u.role === 'admin' ? 'Supervisor' : 'Operador'}</span>
              ${u.role !== 'admin' && u.condo_name ? `<span class="pill">${esc('Condomínio: ' + u.condo_name)}</span>` : ''}
              ${inactive ? '<span class="pill off">Suspenso</span>' : ''}
              ${isSelf ? '<span class="mono">(Você)</span>' : ''}
            </div>
            <div class="mono">${esc(u.email)}</div>
            <div class="user-perms-summary">${esc(summarizeUserPerms(u))}</div>
          </div>
          <div class="user-row-actions">
            <button type="button" class="btn secondary sm" data-edit-acc-user="${u.id}">Editar Privilégios</button>
            ${!isSelf ? `<button type="button" class="btn danger sm" data-del-acc-user="${u.id}">Remover</button>` : ''}
          </div>
        </div>
      `;
          })
          .join('')
      : '<div class="mono">Nenhum usuário cadastrado.</div>';

    listEl.querySelectorAll('[data-edit-acc-user]').forEach((b) => {
      b.addEventListener('click', () => openEditUserModal(Number(b.dataset.editAccUser)));
    });

    listEl.querySelectorAll('[data-del-acc-user]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!confirm('Remover este usuário do sistema?')) return;
        try {
          await api(`/api/users/${b.dataset.delAccUser}`, 'DELETE');
          state.users = state.users.filter((u) => u.id !== Number(b.dataset.delAccUser));
          renderAccountUsers();
          toast('Usuário removido.');
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  async function openAccountModal() {
    if (!state.user) return;
    $('accountProfileMeta').textContent = `${state.user.name} (${state.user.email}) • ${state.user.role === 'admin' ? 'Supervisor' : 'Operador'}`;
    $('curPassInput').value = '';
    $('newPassInput').value = '';
    $('confirmPassInput').value = '';
    if ($('changePassMsg')) {
      $('changePassMsg').textContent = '';
      $('changePassMsg').className = 'account-feedback hidden';
    }

    const isAdmin = state.user.role === 'admin';
    $('adminUsersSection')?.classList.toggle('hidden', !isAdmin);
    if (isAdmin) {
      populateCondoSelect($('newUserCondo'), null);
      try {
        const res = await api('/api/users');
        state.users = res.users || [];
      } catch {}
      renderAccountUsers();
    }
    $('accountModal')?.classList.remove('hidden');
  }

  $('btnAccountModal')?.addEventListener('click', openAccountModal);
  $('btnCloseAccount')?.addEventListener('click', () => $('accountModal')?.classList.add('hidden'));
  $('accountModal')?.addEventListener('click', (e) => {
    if (e.target === $('accountModal')) $('accountModal').classList.add('hidden');
  });

  $('btnChangePass')?.addEventListener('click', async () => {
    const currentPassword = $('curPassInput').value;
    const newPassword = $('newPassInput').value;
    const confirmPass = $('confirmPassInput').value;
    const msgEl = $('changePassMsg');
    const setMsg = (text, ok = false) => {
      if (!msgEl) return;
      msgEl.textContent = text;
      msgEl.className = `account-feedback ${ok ? 'ok' : 'err'}`;
    };
    if (!currentPassword || !newPassword) {
      setMsg('Informe a senha atual e a nova senha.');
      return toast('Informe a senha atual e a nova senha.', true);
    }
    if (newPassword.length < 8) {
      setMsg('A nova senha deve ter pelo menos 8 caracteres.');
      return toast('A nova senha deve ter pelo menos 8 caracteres.', true);
    }
    if (newPassword !== confirmPass) {
      setMsg('A confirmação da nova senha não confere.');
      return toast('A confirmação da nova senha não confere.', true);
    }
    const btn = $('btnChangePass');
    if (btn) btn.disabled = true;
    try {
      await api('/api/auth/change-password', 'POST', { currentPassword, newPassword });
      $('curPassInput').value = '';
      $('newPassInput').value = '';
      $('confirmPassInput').value = '';
      const loginName = state.user?.username || state.user?.email || '';
      setMsg(`Senha alterada com sucesso! Ao sair, entre com o usuário "${loginName}" e a nova senha.`, true);
      toast('Senha alterada com sucesso!');
    } catch (err) {
      setMsg(err.message || 'Falha ao alterar senha.');
      toast(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  $('btnAddUser')?.addEventListener('click', async () => {
    const name = $('newUserName').value.trim();
    const username = $('newUserEmail').value.trim();
    const password = $('newUserPass').value;
    const role = $('newUserRole').value;
    const condo_id = role === 'admin' ? null : ($('newUserCondo')?.value ? Number($('newUserCondo').value) : null);
    if (!name || !username || !password) return toast('Preencha nome, usuário e senha.', true);
    if (password.length < 8) return toast('A senha deve ter pelo menos 8 caracteres.', true);
    try {
      const res = await api('/api/users', 'POST', { name, username, password, role, condo_id });
      state.users.push(res.user);
      $('newUserName').value = '';
      $('newUserEmail').value = '';
      $('newUserPass').value = '';
      if ($('newUserCondo')) $('newUserCondo').value = '';
      renderAccountUsers();
      toast(`Usuário "${res.user.name}" cadastrado!`);
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (lightboxState.open) return;
      if (!$('balloonPickerMenu')?.classList.contains('hidden')) {
        closeBalloonPicker();
        return;
      }
      if (!$('balloonModal')?.classList.contains('hidden')) {
        closeBalloonModal();
        return;
      }
      if (!$('balloonOverlay')?.classList.contains('hidden')) {
        closeBalloonOverlay();
        return;
      }
      if (emojiState.open) closeEmojiPicker();
      if (!$('aiResultModal')?.classList.contains('hidden')) {
        $('aiResultModal').classList.add('hidden');
        return;
      }
      if (!$('copilotModal')?.classList.contains('hidden')) {
        $('copilotModal').classList.add('hidden');
        return;
      }
      if (!$('updateModal')?.classList.contains('hidden')) {
        $('updateModal').classList.add('hidden');
        return;
      }
      if (!$('pinModal')?.classList.contains('hidden')) {
        closePinModal();
        return;
      }
      if (state.pinOverlay) {
        closePinOverlay();
        return;
      }
      if (!$('editUserModal')?.classList.contains('hidden')) {
        closeEditUserModal();
        return;
      }
      if (!$('accountModal')?.classList.contains('hidden')) $('accountModal').classList.add('hidden');
    }
  });

  // --- BALÕES DE MENSAGENS SALVAS NO TOPO (OPÇÃO C - PASSAGEM DE PLANTÃO) ---
  const PIN_PRIO_META = {
    urgent: { icon: '🔴', label: 'Urgente', cls: 'prio-urgent', badge: 'urgent', rank: 0 },
    warn: { icon: '🟡', label: 'Atenção', cls: 'prio-warn', badge: 'warn', rank: 1 },
    normal: { icon: '🔵', label: 'Normal', cls: 'prio-normal', badge: 'normal', rank: 2 },
  };

  function sortOpenPins(list) {
    return list.sort((a, b) => {
      const ra = (PIN_PRIO_META[a.priority] || PIN_PRIO_META.normal).rank;
      const rb = (PIN_PRIO_META[b.priority] || PIN_PRIO_META.normal).rank;
      if (ra !== rb) return ra - rb;
      return Number(b.created_at || 0) - Number(a.created_at || 0);
    });
  }

  function applyPinEvent(pin) {
    const wasOpen = state.pinnedNotes.some((x) => x.id === pin.id);
    if (pin.status === 'open') {
      state.resolvedPins = state.resolvedPins.filter((x) => x.id !== pin.id);
      const idx = state.pinnedNotes.findIndex((x) => x.id === pin.id);
      if (idx >= 0) state.pinnedNotes[idx] = pin;
      else state.pinnedNotes.unshift(pin);
      sortOpenPins(state.pinnedNotes);
      // Notify other operators gently when a colleague saves a new shift balloon
      if (!wasOpen && state.user && pin.created_by_user_id && pin.created_by_user_id !== state.user.id) {
        if (pin.priority === 'urgent') beep('error');
        else beep('soft');
        toast(`📌 ${pin.created_by_name} salvou no topo: ${pin.contact_name}`);
      }
    } else {
      state.pinnedNotes = state.pinnedNotes.filter((x) => x.id !== pin.id);
      const rIdx = state.resolvedPins.findIndex((x) => x.id === pin.id);
      if (rIdx >= 0) state.resolvedPins[rIdx] = pin;
      else state.resolvedPins.unshift(pin);
      if (state.pinOverlay?.mode === 'detail' && state.pinOverlay.id === pin.id) {
        closePinOverlay();
      }
    }
    renderPinBar();
    if (state.pinOverlay) renderPinOverlay();
    refreshPinnedBubbleTags();
  }

  function refreshPinnedBubbleTags() {
    const openByWa = new Map();
    for (const p of state.pinnedNotes) {
      if (p.status !== 'open') continue;
      if (p.wa_id) openByWa.set(p.wa_id, p);
      if (Array.isArray(p.linked_tickets)) {
        for (const lt of p.linked_tickets) {
          if (lt.wa_id) openByWa.set(lt.wa_id, p);
        }
      }
    }
    document.querySelectorAll('.msg-bubble[data-msg-wa]').forEach((bubble) => {
      const waId = bubble.dataset.msgWa;
      const existing = bubble.querySelector('.msg-pin-tag');
      const pin = openByWa.get(waId);
      if (pin) {
        if (!existing) {
          const foot = bubble.querySelector('.msg-foot');
          if (foot) {
            const tag = document.createElement('span');
            tag.className = 'msg-pin-tag';
            tag.dataset.openPinId = String(pin.id);
            tag.title = `Mensagem salva no topo por ${pin.created_by_name}`;
            tag.textContent = '📌 Salva no topo';
            foot.prepend(tag);
          }
        } else {
          existing.dataset.openPinId = String(pin.id);
        }
      } else if (existing) {
        existing.remove();
      }
    });
  }

  function renderPinBar() {
    const bar = $('pinBar');
    const topBtn = $('btnTopPins');
    const pillsEl = $('pinBarPills');
    const countEl = $('pinBarCount');
    const drawerChip = $('btnPinDrawer');
    if (!bar || !pillsEl) return;

    const openPins = state.pinnedNotes || [];
    const hasOpen = openPins.length > 0;
    bar.classList.toggle('hidden', !hasOpen);
    topBtn?.classList.toggle('hidden', hasOpen);

    if (!hasOpen) {
      pillsEl.innerHTML = '';
      if (countEl) countEl.textContent = '0';
      return;
    }

    const hasUrgent = openPins.some((p) => p.priority === 'urgent');
    drawerChip?.classList.toggle('has-urgent', hasUrgent);
    if (countEl) countEl.textContent = String(openPins.length);

    const activePinId = state.pinOverlay?.mode === 'detail' ? state.pinOverlay.id : null;
    pillsEl.innerHTML = openPins
      .map((p) => {
        const meta = PIN_PRIO_META[p.priority] || PIN_PRIO_META.normal;
        const linked = Array.isArray(p.linked_tickets) ? p.linked_tickets : [];
        const uniqueChats = new Set(linked.map((x) => x.ticket_id)).size;
        const msgItems = linked.filter((x) => Boolean(x.wa_id)).length;
        const doneCount = linked.filter((x) => x.done).length;
        let badgeTxt = '';
        if (linked.length > 1) {
          if (doneCount > 0) badgeTxt = `${doneCount}/${linked.length}`;
          else if (uniqueChats > 1 && msgItems > 0) badgeTxt = `${uniqueChats} chats • ${linked.length} itens`;
          else if (uniqueChats > 1) badgeTxt = `${uniqueChats} chats`;
          else badgeTxt = `${linked.length} msgs`;
        }
        const multiTag = badgeTxt
          ? `<span class="pin-pill-multi" title="${doneCount}/${linked.length} itens verificados">${esc(badgeTxt)}</span>`
          : '';
        const snippet = p.note || p.message_preview || 'Recado salvo';
        return `
          <button type="button" class="pin-pill ${meta.cls} ${activePinId === p.id ? 'active' : ''}" data-pin-pill="${p.id}" title="${esc(p.contact_name)} — ${esc(snippet)} (salvo por ${esc(p.created_by_name)})">
            <span>${meta.icon}</span>
            ${multiTag}
            <span class="pin-pill-who">${esc(p.contact_name)}</span>
            <span class="pin-pill-txt">• ${esc(snippet)}</span>
          </button>
        `;
      })
      .join('');

    pillsEl.querySelectorAll('[data-pin-pill]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.pinPill);
        if (state.pinOverlay?.mode === 'detail' && state.pinOverlay.id === id) {
          closePinOverlay();
        } else {
          state.pinOverlay = { mode: 'detail', id };
          renderPinBar();
          renderPinOverlay();
        }
      });
    });
  }

  function closePinOverlay() {
    state.pinOverlay = null;
    $('pinOverlay')?.classList.add('hidden');
    renderPinBar();
  }

  async function openPinDrawer(tab = 'open') {
    state.pinOverlay = { mode: 'drawer', tab, search: '' };
    renderPinBar();
    renderPinOverlay();
    try {
      const [openRes, resRes] = await Promise.all([
        api('/api/pins?status=open&limit=100'),
        api('/api/pins?status=resolved&limit=60'),
      ]);
      state.pinnedNotes = openRes.pins || [];
      state.resolvedPins = resRes.pins || [];
      renderPinBar();
      if (state.pinOverlay?.mode === 'drawer') renderPinOverlay();
    } catch {}
  }

  function jumpToPinTicket(pin, specificTicketId = null, specificWaId = null) {
    const tid = Number(specificTicketId || pin?.ticket_id || 0);
    if (!tid) return;
    const tk = state.allTickets.find((x) => x.id === tid);
    if (!tk) {
      toast('Essa conversa não está carregada na lista atual.', true);
      return;
    }
    closePinOverlay();
    openTicketDirect(tk, specificWaId !== null ? specificWaId : pin?.wa_id || null);
  }

  async function togglePinLinkedItem(pinId, itemId, ticketId = 0) {
    try {
      const res = await api(`/api/pins/${pinId}/toggle-ticket`, 'POST', { itemId, ticketId });
      if (res.pin) applyPinEvent(res.pin);
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function resolvePinById(id) {
    try {
      const res = await api(`/api/pins/${id}/resolve`, 'POST', {});
      if (res.pin) applyPinEvent(res.pin);
      toast('✓ Balão marcado como concluído!');
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function reopenPinById(id) {
    try {
      const res = await api(`/api/pins/${id}/reopen`, 'POST', {});
      if (res.pin) applyPinEvent(res.pin);
      toast('Balão reaberto no topo!');
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function deletePinById(id) {
    if (!confirm('Remover permanentemente este balão de plantão?')) return;
    try {
      await api(`/api/pins/${id}`, 'DELETE');
      state.pinnedNotes = state.pinnedNotes.filter((x) => x.id !== id);
      state.resolvedPins = state.resolvedPins.filter((x) => x.id !== id);
      if (state.pinOverlay?.mode === 'detail' && state.pinOverlay.id === id) closePinOverlay();
      else if (state.pinOverlay) renderPinOverlay();
      renderPinBar();
      refreshPinnedBubbleTags();
      toast('Balão removido.');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function renderPinOverlay() {
    const box = $('pinOverlay');
    const content = $('pinOverlayContent');
    if (!box || !content) return;
    if (!state.pinOverlay) {
      box.classList.add('hidden');
      return;
    }
    const barHidden = $('pinBar')?.classList.contains('hidden');
    box.classList.toggle('from-topbar', Boolean(barHidden));
    box.classList.remove('hidden');

    const canResolve = can('can_resolve_pins');

    if (state.pinOverlay.mode === 'detail') {
      const pin = state.pinnedNotes.find((x) => x.id === state.pinOverlay.id) || state.resolvedPins.find((x) => x.id === state.pinOverlay.id);
      if (!pin) {
        closePinOverlay();
        return;
      }
      const meta = PIN_PRIO_META[pin.priority] || PIN_PRIO_META.normal;
      const accColor = pin.session_name ? getAccountColor(pin.session_name) : '#25d366';
      const mediaHtml = pin.media_url
        ? buildMediaHtml({
            media_url: pin.media_url,
            media_mime: pin.media_mime,
            media_filename: pin.media_filename,
            type: pin.message_type,
          })
        : '';
      const canDelete = isAdmin() || (state.user && pin.created_by_user_id === state.user.id);
      const linked = Array.isArray(pin.linked_tickets) ? pin.linked_tickets : [];
      const hasRichList = linked.length > 1 || (linked.length === 1 && Boolean(linked[0].wa_id));
      const doneCount = linked.filter((x) => x.done).length;

      // Group linked items by conversation/contact so the contact header comes right alongside all its selected messages!
      const groupsByTicket = new Map();
      for (const lt of linked) {
        const key = Number(lt.ticket_id);
        if (!groupsByTicket.has(key)) {
          groupsByTicket.set(key, {
            ticket_id: key,
            contact_name: lt.contact_name || 'Contato',
            contact_phone: lt.contact_phone || '',
            session_name: lt.session_name || '',
            session_label: lt.session_label || lt.session_name || '',
            items: [],
          });
        }
        groupsByTicket.get(key).items.push(lt);
      }

      const linkedHtml = hasRichList
        ? `
          <div class="pin-linked-section">
            <div class="pin-linked-head">
              <span>${groupsByTicket.size} contato${groupsByTicket.size === 1 ? '' : 's'} • ${linked.length} mensage${linked.length === 1 ? 'm' : 'ns'}</span>
              <span>${doneCount}/${linked.length} verificadas</span>
            </div>
            <div class="pin-linked-list">
              ${Array.from(groupsByTicket.values())
                .map((grp) => {
                  const ltColor = grp.session_name ? getAccountColor(grp.session_name) : '#25d366';
                  const phoneTxt =
                    grp.contact_phone && grp.contact_phone !== grp.contact_name ? grp.contact_phone : '';
                  return `
                    <div class="pin-contact-group">
                      <div class="pin-contact-group-head">
                        <div class="pin-contact-group-who">
                          <span class="pin-contact-group-name">👤 ${esc(grp.contact_name)}</span>
                          ${phoneTxt ? `<span class="pin-contact-group-phone">${esc(phoneTxt)}</span>` : ''}
                          ${grp.session_label ? `<span class="account-pill"><i style="background:${ltColor}"></i>${esc(grp.session_label)}</span>` : ''}
                        </div>
                        <button type="button" class="btn secondary sm" data-pin-jump-tk="${grp.ticket_id}" data-pin-jump-wa="${esc(grp.items[0]?.wa_id || '')}">💬 Abrir</button>
                      </div>
                      <div class="pin-msg-sublist">
                        ${grp.items
                          .map((it) => {
                            const itMedia = it.media_url
                              ? buildMediaHtml({
                                  media_url: it.media_url,
                                  media_mime: it.media_mime,
                                  media_filename: it.media_filename,
                                  type: it.message_type,
                                })
                              : '';
                            const tsTxt = it.timestamp ? fmtDateTimeShort(it.timestamp) : '';
                            return `
                              <div class="pin-msg-entry ${it.done ? 'is-done' : ''}">
                                ${
                                  canResolve && pin.status === 'open'
                                    ? `<button type="button" class="pin-linked-check" data-pin-toggle-item="${esc(it.item_id)}" data-pin-toggle-pin="${pin.id}" data-pin-toggle-tkid="${it.ticket_id}" title="${it.done ? 'Desmarcar' : 'Marcar esta mensagem como vista'}">${it.done ? '✓' : ''}</button>`
                                    : `<span class="pin-linked-check" style="cursor:default">${it.done ? '✓' : ''}</span>`
                                }
                                <div class="pin-msg-entry-body">
                                  <div class="pin-msg-entry-text">${esc(it.preview || '(sem texto)')}</div>
                                  ${itMedia}
                                  <div class="pin-msg-entry-meta">
                                    ${it.sender_name && !it.from_me ? `<span>${esc(it.sender_name)}</span>` : it.from_me ? '<span>Central</span>' : ''}
                                    ${tsTxt ? `<span>${esc(tsTxt)}</span>` : ''}
                                    ${it.done && it.done_by ? `<span style="color:#86efac">✓ vista por ${esc(it.done_by)}</span>` : ''}
                                  </div>
                                </div>
                                ${
                                  it.wa_id
                                    ? `<button type="button" class="pin-msg-jump-btn" data-pin-jump-tk="${it.ticket_id}" data-pin-jump-wa="${esc(it.wa_id)}" title="Ir exatamente para esta mensagem no chat">↗</button>`
                                    : ''
                                }
                              </div>
                            `;
                          })
                          .join('')}
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

      content.innerHTML = `
        <div class="pin-ov-head">
          <div class="pin-ov-title">
            <span class="pin-prio-badge ${meta.badge}">${meta.icon} ${esc(meta.label)}</span>
            <span class="pin-ov-title-text">${esc(pin.contact_name)}</span>
          </div>
          <button type="button" class="btn ghost sm" data-pin-ov-close title="Fechar">✕</button>
        </div>

        <div class="pin-detail-meta">
          ${pin.session_name ? `<span class="account-pill"><i style="background:${accColor}"></i>${esc(pin.session_label || pin.session_name)}</span>` : '<span class="subtle-badge">Recado Interno</span>'}
          <span>Salvo por <strong>${esc(pin.created_by_name)}</strong></span>
          <span>• ${esc(fmtDateTimeShort(pin.created_at))}</span>
        </div>

        ${
          !hasRichList
            ? `<div class="pin-detail-body">
                <div>${esc(pin.message_preview || '(sem texto)')}</div>
                ${mediaHtml}
              </div>`
            : ''
        }

        ${linkedHtml}

        ${pin.note ? `<div class="pin-detail-note"><strong>📝 Observação do operador:</strong> ${esc(pin.note)}</div>` : ''}
        ${
          pin.status === 'resolved'
            ? `<div class="pin-detail-resolved">✓ Concluído por <strong>${esc(pin.resolved_by_name || 'Operador')}</strong> em ${esc(fmtDateTimeShort(pin.resolved_at))}</div>`
            : ''
        }

        <div class="pin-ov-actions">
          ${canDelete ? `<button type="button" class="btn ghost sm" data-pin-del="${pin.id}" style="margin-right:auto;color:#fda4af">Excluir</button>` : ''}
          ${!hasRichList && pin.ticket_id ? `<button type="button" class="btn secondary sm" data-pin-jump="${pin.id}">💬 Ir para a conversa</button>` : ''}
          ${
            pin.status === 'open' && canResolve
              ? `<button type="button" class="btn primary sm" data-pin-resolve="${pin.id}">${linked.length > 1 ? '✓ Concluir Todas' : '✓ Marcar como Concluído'}</button>`
              : pin.status === 'resolved' && canResolve
                ? `<button type="button" class="btn secondary sm" data-pin-reopen="${pin.id}">↺ Reabrir no Topo</button>`
                : ''
          }
        </div>
      `;
    } else {
      const tab = state.pinOverlay.tab === 'resolved' ? 'resolved' : 'open';
      const q = String(state.pinOverlay.search || '').trim().toLowerCase();
      const source = tab === 'resolved' ? state.resolvedPins : state.pinnedNotes;
      const filtered = source.filter((p) => {
        if (!q) return true;
        const linkedHay = Array.isArray(p.linked_tickets)
          ? p.linked_tickets.map((lt) => `${lt.contact_name} ${lt.preview}`).join(' ')
          : '';
        return `${p.contact_name} ${p.message_preview} ${p.note} ${p.created_by_name} ${p.session_label} ${linkedHay}`.toLowerCase().includes(q);
      });

      content.innerHTML = `
        <div class="pin-ov-head">
          <div class="pin-ov-title">
            <span>📌</span>
            <span class="pin-ov-title-text">Balões de Plantão (Passagem de Turno)</span>
          </div>
          <button type="button" class="btn ghost sm" data-pin-ov-close title="Fechar">✕</button>
        </div>

        <div class="pin-drawer-bar">
          <button type="button" class="pin-tab-btn ${tab === 'open' ? 'active' : ''}" data-pin-tab="open">Pendentes (${state.pinnedNotes.length})</button>
          <button type="button" class="pin-tab-btn ${tab === 'resolved' ? 'active' : ''}" data-pin-tab="resolved">Concluídas (${state.resolvedPins.length})</button>
          <button type="button" class="pin-add-btn" style="margin-left:auto" data-pin-new-manual>+ Novo Recado</button>
        </div>

        <input type="text" id="pinDrawerSearch" value="${esc(state.pinOverlay.search || '')}" placeholder="Filtrar por contato, recado ou operador..." style="margin-bottom:10px" />

        <div class="pin-drawer-list">
          ${
            filtered.length
              ? filtered
                  .map((p) => {
                    const meta = PIN_PRIO_META[p.priority] || PIN_PRIO_META.normal;
                    const accColor = p.session_name ? getAccountColor(p.session_name) : '#25d366';
                    const linked = Array.isArray(p.linked_tickets) ? p.linked_tickets : [];
                    const isMulti = linked.length > 1;
                    const byChat = new Map();
                    for (const lt of linked) {
                      const k = Number(lt.ticket_id);
                      if (!byChat.has(k)) {
                        byChat.set(k, {
                          ticket_id: k,
                          wa_id: lt.wa_id || '',
                          contact_name: lt.contact_name || 'Contato',
                          count: 0,
                          doneCount: 0,
                        });
                      }
                      const g = byChat.get(k);
                      g.count += 1;
                      if (lt.done) g.doneCount += 1;
                    }
                    const chatChips = Array.from(byChat.values());
                    return `
                      <div class="pin-drawer-card ${meta.cls}">
                        <div class="pin-drawer-card-head">
                          <div class="row-gap" style="min-width:0">
                            <span>${meta.icon}</span>
                            <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.contact_name)}</strong>
                            ${p.session_name ? `<span class="account-pill"><i style="background:${accColor}"></i>${esc(p.session_label || p.session_name)}</span>` : ''}
                          </div>
                          <span class="mono">${esc(fmtDateTimeShort(p.created_at))}</span>
                        </div>
                        ${
                          isMulti
                            ? `<div class="pin-drawer-linked-chips">
                                ${chatChips
                                  .map((g) => {
                                    const allDone = g.doneCount === g.count;
                                    const cntTxt = g.count > 1 ? ` (${g.count})` : '';
                                    return `<button type="button" class="pin-drawer-chat-chip ${allDone ? 'is-done' : ''}" data-pin-jump-tk="${g.ticket_id}" data-pin-jump-wa="${esc(g.wa_id)}" title="Abrir conversa de ${esc(g.contact_name)}">${allDone ? '✓' : '💬'} ${esc(g.contact_name)}${cntTxt}</button>`;
                                  })
                                  .join('')}
                              </div>`
                            : `<div class="pin-drawer-card-preview">${esc(p.message_preview || '(sem texto)')}</div>`
                        }
                        ${p.note ? `<div class="pin-drawer-card-note">📝 ${esc(p.note)}</div>` : ''}
                        <div class="pin-drawer-card-foot">
                          <span class="mono">
                            ${
                              p.status === 'resolved'
                                ? `✓ Concluído por ${esc(p.resolved_by_name)} (${esc(fmtDateTimeShort(p.resolved_at))})`
                                : `Salvo por ${esc(p.created_by_name)}`
                            }
                          </span>
                          <div class="row-gap">
                            ${!isMulti && p.ticket_id ? `<button type="button" class="btn secondary sm" data-pin-jump="${p.id}">Abrir chat</button>` : ''}
                            ${isMulti ? `<button type="button" class="btn secondary sm" data-pin-open-detail="${p.id}">Checklist (${linked.filter((x) => x.done).length}/${linked.length})</button>` : ''}
                            ${
                              p.status === 'open' && canResolve
                                ? `<button type="button" class="btn primary sm" data-pin-resolve="${p.id}">✓ Concluir</button>`
                                : p.status === 'resolved' && canResolve
                                  ? `<button type="button" class="btn secondary sm" data-pin-reopen="${p.id}">↺ Reabrir</button>`
                                  : ''
                            }
                          </div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
              : `<div class="empty-hint">${tab === 'open' ? 'Nenhuma mensagem pendente no topo agora! Tudo em dia.' : 'Nenhuma pendência concluída encontrada.'}</div>`
          }
        </div>
      `;

      const searchInp = content.querySelector('#pinDrawerSearch');
      if (searchInp) {
        searchInp.addEventListener('input', () => {
          if (!state.pinOverlay) return;
          state.pinOverlay.search = searchInp.value;
          const pos = searchInp.selectionStart;
          renderPinOverlay();
          const nextInp = $('pinOverlayContent')?.querySelector('#pinDrawerSearch');
          if (nextInp) {
            nextInp.focus();
            try { nextInp.setSelectionRange(pos, pos); } catch {}
          }
        });
      }
    }

    content.querySelector('[data-pin-ov-close]')?.addEventListener('click', closePinOverlay);
    content.querySelector('[data-pin-new-manual]')?.addEventListener('click', () => {
      closePinOverlay();
      openPinModalManual();
    });
    content.querySelectorAll('[data-pin-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        if (!state.pinOverlay) return;
        state.pinOverlay.tab = b.dataset.pinTab;
        renderPinOverlay();
      });
    });
    content.querySelectorAll('[data-pin-jump]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = Number(b.dataset.pinJump);
        const pin = state.pinnedNotes.find((x) => x.id === id) || state.resolvedPins.find((x) => x.id === id);
        jumpToPinTicket(pin);
      });
    });
    content.querySelectorAll('[data-pin-jump-tk]').forEach((b) => {
      b.addEventListener('click', () => {
        jumpToPinTicket(null, Number(b.dataset.pinJumpTk), b.dataset.pinJumpWa || null);
      });
    });
    content.querySelectorAll('[data-pin-toggle-item]').forEach((b) => {
      b.addEventListener('click', () => {
        const pid = Number(b.dataset.pinTogglePin);
        const itemId = b.dataset.pinToggleItem || '';
        const tid = Number(b.dataset.pinToggleTkid || 0);
        if (pid && (itemId || tid)) togglePinLinkedItem(pid, itemId, tid);
      });
    });
    content.querySelectorAll('[data-pin-open-detail]').forEach((b) => {
      b.addEventListener('click', () => {
        state.pinOverlay = { mode: 'detail', id: Number(b.dataset.pinOpenDetail) };
        renderPinBar();
        renderPinOverlay();
      });
    });
    content.querySelectorAll('[data-pin-resolve]').forEach((b) => {
      b.addEventListener('click', () => resolvePinById(Number(b.dataset.pinResolve)));
    });
    content.querySelectorAll('[data-pin-reopen]').forEach((b) => {
      b.addEventListener('click', () => reopenPinById(Number(b.dataset.pinReopen)));
    });
    content.querySelectorAll('[data-pin-del]').forEach((b) => {
      b.addEventListener('click', () => deletePinById(Number(b.dataset.pinDel)));
    });
  }

  function setPinDraftPriority(prio) {
    if (!state.pinDraft) return;
    state.pinDraft.priority = prio;
    $('pinPrioGroup')?.querySelectorAll('[data-pin-prio]').forEach((b) => {
      b.classList.toggle('active', b.dataset.pinPrio === prio);
    });
  }

  function renderPinTicketPicker() {
    if (!state.pinDraft) return;
    const sel = state.pinDraft.selectedTicketIds;
    const filterUnread = state.pinDraft.filter === 'unread';
    const q = ($('pinTicketSearch')?.value || '').trim().toLowerCase();

    $('btnPinFilterAll')?.classList.toggle('active', !filterUnread);
    $('btnPinFilterUnread')?.classList.toggle('active', filterUnread);
    $('btnPinClearSel')?.classList.toggle('hidden', sel.size === 0);

    const countEl = $('pinSelectedCount');
    if (countEl) countEl.textContent = `${sel.size} selecionada${sel.size === 1 ? '' : 's'}`;

    const groupWrap = $('pinGroupModeWrap');
    if (groupWrap) groupWrap.classList.toggle('hidden', sel.size < 2);

    const chipsEl = $('pinSelectedChips');
    if (chipsEl) {
      if (sel.size > 0) {
        chipsEl.classList.remove('hidden');
        chipsEl.innerHTML = Array.from(sel)
          .map((tid) => {
            const tk = state.allTickets.find((x) => x.id === tid);
            const name = tk ? displayContactName(tk) : `#${tid}`;
            return `<button type="button" class="pin-sel-chip" data-pin-rm-tk="${tid}" title="Clique para remover">${esc(name)} ✕</button>`;
          })
          .join('');
        chipsEl.querySelectorAll('[data-pin-rm-tk]').forEach((b) => {
          b.addEventListener('click', () => {
            const tid = Number(b.dataset.pinRmTk);
            if (state.pinDraft?.mode === 'messages' && tid === state.pinDraft.ticketId) {
              toast('A conversa das mensagens selecionadas permanece vinculada.', false);
              return;
            }
            sel.delete(tid);
            renderPinTicketPicker();
          });
        });
      } else {
        chipsEl.classList.add('hidden');
        chipsEl.innerHTML = '';
      }
    }

    const listEl = $('pinTicketList');
    if (!listEl) return;
    const tickets = (state.allTickets || []).filter((t) => {
      if (filterUnread && Number(t.unread_count || 0) <= 0) return false;
      if (!q) return true;
      const hay = `${displayContactName(t)} ${t.contact_phone || ''} ${t.session_label || t.session_name || ''} ${t.last_message_text || ''}`.toLowerCase();
      return hay.includes(q);
    });

    listEl.innerHTML = tickets.length
      ? tickets
          .slice(0, 80)
          .map((t) => {
            const checked = sel.has(t.id);
            const accColor = getAccountColor(t.session_name);
            const unread = Number(t.unread_count || 0);
            return `
              <div class="pin-ticket-row ${checked ? 'selected' : ''}" data-pin-pick-tk="${t.id}">
                <span class="pin-ticket-check">${checked ? '✓' : ''}</span>
                <div class="pin-ticket-info">
                  <div class="pin-ticket-top">
                    <span class="pin-ticket-name">${esc(displayContactName(t))}</span>
                    <div class="row-gap" style="gap:5px;flex-shrink:0">
                      ${unread > 0 ? `<span class="unread-badge">${unread}</span>` : ''}
                      <span class="account-pill"><i style="background:${accColor}"></i>${esc(t.session_label || t.session_name)}</span>
                    </div>
                  </div>
                  <div class="pin-ticket-sub">${esc(displayBody(t.last_message_text || '') || 'Clique para selecionar')}</div>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="empty-hint" style="padding:14px">${filterUnread ? 'Nenhuma conversa não lida no momento.' : 'Nenhuma conversa encontrada.'}</div>`;

    listEl.querySelectorAll('[data-pin-pick-tk]').forEach((row) => {
      row.addEventListener('click', () => {
        const tid = Number(row.dataset.pinPickTk);
        if (sel.has(tid)) {
          if (state.pinDraft?.mode === 'messages' && tid === state.pinDraft.ticketId) return;
          sel.delete(tid);
        } else {
          if (sel.size >= 30) return toast('Limite máximo de 30 conversas por balão.', true);
          sel.add(tid);
        }
        renderPinTicketPicker();
      });
    });

    const saveBtn = $('btnSavePin');
    const isAppendMode = Boolean($('pinTargetAppend')?.checked && $('pinTargetSelect')?.value);
    if (saveBtn) {
      if (isAppendMode) {
        const msgCnt = state.pinDraft.waIds?.length || sel.size || 1;
        saveBtn.textContent = `📌 Adicionar ao Balão (${msgCnt})`;
      } else if (sel.size > 1 && $('pinModeSeparate')?.checked) {
        saveBtn.textContent = `📌 Salvar ${sel.size} Balões no Topo`;
      } else if (sel.size > 1) {
        saveBtn.textContent = `📌 Salvar Balão (${sel.size} conversas)`;
      } else if (state.pinDraft.waIds?.length > 1) {
        saveBtn.textContent = `📌 Salvar ${state.pinDraft.waIds.length} Mensagens no Topo`;
      } else {
        saveBtn.textContent = '📌 Salvar no Topo';
      }
    }
  }

  function syncPinTargetUI() {
    const openPins = state.pinnedNotes || [];
    const wrap = $('pinTargetWrap');
    const selEl = $('pinTargetSelect');
    const isAppend = Boolean($('pinTargetAppend')?.checked && openPins.length > 0);
    if (wrap) wrap.classList.toggle('hidden', openPins.length === 0);
    if (selEl) {
      if (openPins.length > 0) {
        const prev = selEl.value;
        selEl.innerHTML = openPins
          .map((p) => {
            const meta = PIN_PRIO_META[p.priority] || PIN_PRIO_META.normal;
            const cnt = Array.isArray(p.linked_tickets) && p.linked_tickets.length ? ` (${p.linked_tickets.length} itens)` : '';
            return `<option value="${p.id}">${meta.icon} ${esc(p.contact_name)}${cnt}</option>`;
          })
          .join('');
        if (prev && openPins.some((p) => String(p.id) === String(prev))) selEl.value = prev;
      }
      selEl.classList.toggle('hidden', !isAppend);
    }
    $('pinManualFields')?.classList.toggle('hidden', isAppend);
    if ($('pinGroupModeWrap') && isAppend) $('pinGroupModeWrap').classList.add('hidden');
    else if (state.pinDraft) {
      $('pinGroupModeWrap')?.classList.toggle('hidden', (state.pinDraft.selectedTicketIds?.size || 0) < 2);
    }
    renderPinTicketPicker();
  }

  function openPinModalForMessages(ticketId, msgs, onDone = null) {
    const msgList = Array.isArray(msgs) ? msgs.filter(Boolean) : [];
    if (!msgList.length) return;
    const tk = state.allTickets.find((x) => x.id === Number(ticketId));
    const singleExisting =
      msgList.length === 1 ? state.pinnedNotes.find((p) => p.wa_id === msgList[0].wa_id && p.status === 'open') : null;
    const preSel = new Set([Number(ticketId)]);
    if (Array.isArray(singleExisting?.linked_tickets)) {
      singleExisting.linked_tickets.forEach((lt) => {
        if (lt.ticket_id) preSel.add(Number(lt.ticket_id));
      });
    }
    state.pinDraft = {
      mode: 'messages',
      ticketId: Number(ticketId),
      waIds: msgList.map((m) => m.wa_id).filter(Boolean),
      priority: singleExisting?.priority || 'warn',
      selectedTicketIds: preSel,
      filter: 'all',
      onDone,
    };
    $('pinModalTitle').textContent =
      msgList.length > 1
        ? `Enviar ${msgList.length} Mensagens para Plantão`
        : singleExisting
          ? 'Atualizar Balão no Topo (Plantão)'
          : 'Salvar Mensagem no Topo (Plantão)';
    $('pinMsgPreviewBox')?.classList.remove('hidden');
    const who = tk ? displayContactName(tk) : 'Contato';
    const acc = tk ? tk.session_label || tk.session_name : '';
    const phone = tk ? formatPhoneDisplay(tk) : '';
    $('pinMsgPreviewMeta').textContent = `👤 ${who}${phone && phone !== who ? ` (${phone})` : ''}${acc ? ` • ${acc}` : ''} — ${msgList.length} mensage${msgList.length === 1 ? 'm' : 'ns'}`;
    $('pinMsgPreviewBody').innerHTML = `<div class="pin-preview-lines">${msgList
      .slice(0, 8)
      .map((m) => `<div class="pin-preview-line">${esc(getQuoteLabel(m))}</div>`)
      .join('')}${msgList.length > 8 ? `<div class="mono">+ ${msgList.length - 8} mensagem(ns)...</div>` : ''}</div>`;
    $('pinManualContact').value = '';
    $('pinTicketSearch').value = '';
    $('pinNoteInput').value = singleExisting?.note || '';
    if ($('pinModeSingle')) $('pinModeSingle').checked = true;
    if ($('pinTargetNew')) $('pinTargetNew').checked = true;
    if ($('pinTargetAppend')) $('pinTargetAppend').checked = false;
    setPinDraftPriority(state.pinDraft.priority);
    syncPinTargetUI();
    $('pinModal')?.classList.remove('hidden');
    setTimeout(() => $('pinNoteInput')?.focus(), 40);
  }

  function openPinModalManual() {
    state.pinDraft = {
      mode: 'manual',
      waIds: [],
      priority: 'warn',
      selectedTicketIds: new Set(),
      filter: 'all',
      onDone: null,
    };
    $('pinModalTitle').textContent = 'Novo Balão de Plantão (1 ou mais conversas)';
    $('pinMsgPreviewBox')?.classList.add('hidden');
    $('pinManualContact').value = '';
    $('pinTicketSearch').value = '';
    $('pinNoteInput').value = '';
    if ($('pinModeSingle')) $('pinModeSingle').checked = true;
    if ($('pinTargetNew')) $('pinTargetNew').checked = true;
    if ($('pinTargetAppend')) $('pinTargetAppend').checked = false;
    setPinDraftPriority('warn');
    syncPinTargetUI();
    $('pinModal')?.classList.remove('hidden');
    setTimeout(() => $('pinTicketSearch')?.focus(), 40);
  }

  function closePinModal() {
    state.pinDraft = null;
    $('pinModal')?.classList.add('hidden');
  }

  $('pinPrioGroup')?.querySelectorAll('[data-pin-prio]').forEach((btn) => {
    btn.addEventListener('click', () => setPinDraftPriority(btn.dataset.pinPrio));
  });
  $('pinTargetNew')?.addEventListener('change', syncPinTargetUI);
  $('pinTargetAppend')?.addEventListener('change', syncPinTargetUI);
  $('pinTargetSelect')?.addEventListener('change', renderPinTicketPicker);
  $('pinTicketSearch')?.addEventListener('input', renderPinTicketPicker);
  $('btnPinFilterAll')?.addEventListener('click', () => {
    if (!state.pinDraft) return;
    state.pinDraft.filter = 'all';
    renderPinTicketPicker();
  });
  $('btnPinFilterUnread')?.addEventListener('click', () => {
    if (!state.pinDraft) return;
    state.pinDraft.filter = 'unread';
    renderPinTicketPicker();
  });
  $('btnPinClearSel')?.addEventListener('click', () => {
    if (!state.pinDraft) return;
    state.pinDraft.selectedTicketIds.clear();
    if (state.pinDraft.mode === 'messages' && state.pinDraft.ticketId) {
      state.pinDraft.selectedTicketIds.add(state.pinDraft.ticketId);
    }
    renderPinTicketPicker();
  });
  $('pinModeSingle')?.addEventListener('change', renderPinTicketPicker);
  $('pinModeSeparate')?.addEventListener('change', renderPinTicketPicker);
  $('btnClosePinModal')?.addEventListener('click', closePinModal);
  $('btnCancelPin')?.addEventListener('click', closePinModal);
  $('pinModal')?.addEventListener('click', (e) => {
    if (e.target === $('pinModal')) closePinModal();
  });
  $('btnTopPins')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (state.pinOverlay?.mode === 'drawer') closePinOverlay();
    else openPinDrawer('open');
  });
  $('btnPinDrawer')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (state.pinOverlay?.mode === 'drawer') closePinOverlay();
    else openPinDrawer('open');
  });
  $('btnNewManualPin')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closePinOverlay();
    openPinModalManual();
  });

  $('btnSavePin')?.addEventListener('click', async () => {
    if (!state.pinDraft) return;
    const draft = state.pinDraft;
    const note = ($('pinNoteInput')?.value || '').trim();
    const contactName = ($('pinManualContact')?.value || '').trim();
    const priority = draft.priority || 'warn';
    const ticketIds = Array.from(draft.selectedTicketIds || []);
    const appendToPinId =
      $('pinTargetAppend')?.checked && $('pinTargetSelect')?.value ? Number($('pinTargetSelect').value) : null;
    const groupMode = !appendToPinId && ticketIds.length > 1 && $('pinModeSeparate')?.checked ? 'separate' : 'single';

    const payload = { priority, note, ticketIds, groupMode };
    if (appendToPinId) payload.appendToPinId = appendToPinId;
    if (contactName && !appendToPinId) payload.contactName = contactName;

    if (draft.mode === 'messages') {
      payload.ticketId = draft.ticketId;
      payload.waIds = draft.waIds || [];
    } else if (ticketIds.length === 0) {
      if (appendToPinId) {
        return toast('Selecione pelo menos 1 conversa para adicionar ao balão.', true);
      }
      if (!contactName && !note) {
        return toast('Selecione pelo menos 1 conversa ou escreva uma observação/recado.', true);
      }
      payload.contactName = contactName || 'Recado de Plantão';
      payload.messagePreview = note || contactName;
    }

    const btn = $('btnSavePin');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/pins', 'POST', payload);
      const list = Array.isArray(res.pins) && res.pins.length ? res.pins : res.pin ? [res.pin] : [];
      list.forEach((p) => applyPinEvent(p));
      const onDone = draft.onDone;
      closePinModal();
      if (typeof onDone === 'function') onDone();
      if (res.appended) {
        toast(`📌 Adicionado ao balão "${res.pin?.contact_name || 'Plantão'}"!`);
      } else if (list.length > 1) {
        toast(`📌 ${list.length} balões de plantão salvos no topo!`);
      } else if (draft.waIds?.length > 1) {
        toast(`📌 ${draft.waIds.length} mensagens salvas no balão do topo junto com o contato!`);
      } else if (ticketIds.length > 1) {
        toast(`📌 Balão com ${ticketIds.length} conversas salvo no topo para toda a equipe!`);
      } else {
        toast(res.updated ? '📌 Balão de plantão atualizado!' : '📌 Salvo no topo para toda a equipe!');
      }
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  $('pinNoteInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('btnSavePin')?.click();
    }
  });

  // Close floating pin overlay when clicking outside, and open detail when clicking inline "📌 Salva no topo" chip
  document.addEventListener('click', (e) => {
    const inlinePin = e.target.closest('[data-open-pin-id]');
    if (inlinePin) {
      e.stopPropagation();
      const id = Number(inlinePin.dataset.openPinId);
      state.pinOverlay = { mode: 'detail', id };
      renderPinBar();
      renderPinOverlay();
      return;
    }
    if (
      state.pinOverlay &&
      !e.target.closest('#pinOverlay') &&
      !e.target.closest('#pinBar') &&
      !e.target.closest('#btnTopPins')
    ) {
      closePinOverlay();
    }
  });

  // --- COPILOTO INTERNO DE IA (R$ 0/MÊS — GEMINI + GROQ + MANUAL DOS CONDOMÍNIOS) ---
  function buildAiInlineCardHtml(waId, item) {
    if (!item) return '';
    const chips = Array.isArray(item.extracted) && item.extracted.length
      ? `<div class="ai-inline-chips">${item.extracted
          .map(
            (x) =>
              `<button type="button" class="ai-copy-chip" data-ai-copy="${esc(x.value)}" title="Clique para copiar">${esc(x.label)}: <strong>${esc(x.value)}</strong> 📋</button>`
          )
          .join('')}</div>`
      : '';
    const provTag = item.provider === 'groq' ? 'Groq Grátis' : 'Gemini Grátis';
    const cacheTag = item.cached ? ' • cache' : '';
    return `
      <div class="ai-inline-card">
        <div class="ai-inline-head">
          <span>✨ ${item.kind === 'photo' ? 'Leitura da Foto' : 'Transcrição do Copiloto'}</span>
          <span>${esc(provTag)}${cacheTag}</span>
        </div>
        ${item.summary ? `<div class="ai-inline-summary"><strong>📌 Resumo:</strong> ${esc(item.summary)}</div>` : ''}
        ${item.transcript ? `<div><strong>Texto:</strong> ${esc(item.transcript)}</div>` : ''}
        ${chips}
        <div class="row-gap" style="justify-content:flex-end">
          <button type="button" class="btn pin-action-btn sm" data-ai-pin-wa="${esc(waId)}">📌 Mandar p/ Plantão</button>
        </div>
      </div>
    `;
  }

  async function handleInlineAiMedia(btn, waId, kind, box) {
    if (!waId) return;
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = kind === 'photo' ? '⏳ Lendo foto...' : '⏳ Transcrevendo...';
    try {
      const endpoint = kind === 'photo' ? '/api/copilot/read-photo' : '/api/copilot/transcribe';
      const res = await api(endpoint, 'POST', { waId });
      const data = { ...(res.result || {}), kind };
      state.aiInlineCache[waId] = data;
      const slot = Array.from(box.querySelectorAll('[data-ai-slot]')).find((s) => s.dataset.aiSlot === waId);
      if (slot) slot.innerHTML = buildAiInlineCardHtml(waId, data);
      btn.textContent = kind === 'photo' ? '✅ Foto lida' : '✅ Transcrito';
      toast(data.cached ? '✨ Carregado do cache local (R$ 0)!' : '✨ Concluído pelo Copiloto!');
    } catch (err) {
      btn.textContent = orig;
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  }

  function renderCopilotUI() {
    const c = state.copilotState || {};
    const ready = Boolean(c.ready);
    const f = c.features || {};

    $('btnTopCopilot')?.classList.toggle('is-ready', ready);
    $('btnChatAiSummary')?.classList.toggle('hidden', !(ready && (f.summarize || f.occurrence)));
    $('btnChatAiRadar')?.classList.toggle('hidden', !(ready && f.radar !== false));
    $('btnAiCompose')?.classList.toggle('hidden', !(ready && (f.suggest || f.improve)));
    $('btnPinShiftSummary')?.classList.toggle('hidden', !(ready && f.shiftSummary));
    renderRadarUI();

    const pill = $('copilotStatusPill');
    if (pill) {
      if (ready) {
        const provs = [c.hasGeminiKey ? 'Gemini' : '', c.hasGroqKey ? 'Groq' : ''].filter(Boolean).join(' + ');
        pill.textContent = `Ativo (${provs} • R$ 0)`;
        pill.className = 'pill ok';
      } else if (!c.enabled) {
        pill.textContent = 'Desativado';
        pill.className = 'pill';
      } else {
        pill.textContent = 'Aguardando chave grátis';
        pill.className = 'pill warn';
      }
    }

    const admin = isAdmin();
    $('btnCopTabConfig')?.classList.toggle('hidden', !admin);
    $('copRuleEditor')?.classList.toggle('hidden', !admin);
    $('btnCopClearGemini')?.classList.toggle('hidden', !c.hasGeminiKey);
    $('btnCopClearGroq')?.classList.toggle('hidden', !c.hasGroqKey);
  }

  function switchCopilotTab(tabName) {
    const isAssist = tabName === 'assist';
    const isRules = tabName === 'rules';
    const isCfg = tabName === 'config' && isAdmin();
    $('btnCopTabAssist')?.classList.toggle('active', isAssist);
    $('btnCopTabRules')?.classList.toggle('active', isRules);
    $('btnCopTabConfig')?.classList.toggle('active', isCfg);
    $('copPanelAssist')?.classList.toggle('hidden', !isAssist);
    $('copPanelRules')?.classList.toggle('hidden', !isRules);
    $('copPanelConfig')?.classList.toggle('hidden', !isCfg);
  }

  function renderCondoRulesList() {
    const listEl = $('copRulesList');
    if (!listEl) return;
    const rules = state.condoRules || [];
    const admin = isAdmin();
    if (!rules.length) {
      listEl.innerHTML = `<div class="empty-hint">${admin ? 'Nenhum manual cadastrado ainda. Cadastre acima as regras dos condomínios para o Copiloto consultar na hora!' : 'Nenhum manual de condomínio cadastrado pelo supervisor.'}</div>`;
      return;
    }
    listEl.innerHTML = rules
      .map(
        (r) => `
      <div class="cop-rule-card">
        <div class="cop-rule-head">
          <div>
            <strong>🏢 ${esc(r.name)}</strong>
            ${r.keywords ? `<span class="mono" style="margin-left:6px">${esc(r.keywords)}</span>` : ''}
          </div>
          ${
            admin
              ? `<div class="row-gap">
                  <button type="button" class="btn secondary sm" data-edit-rule="${r.id}">Editar</button>
                  <button type="button" class="btn danger sm" data-del-rule="${r.id}">Excluir</button>
                </div>`
              : ''
          }
        </div>
        <div class="cop-rule-body">${esc(r.rules_text)}</div>
      </div>
    `
      )
      .join('');

    listEl.querySelectorAll('[data-edit-rule]').forEach((b) => {
      b.addEventListener('click', () => {
        const r = state.condoRules.find((x) => x.id === Number(b.dataset.editRule));
        if (!r) return;
        $('copRuleId').value = String(r.id);
        $('copRuleName').value = r.name || '';
        $('copRuleKeywords').value = r.keywords || '';
        $('copRuleText').value = r.rules_text || '';
        $('btnCopCancelRule')?.classList.remove('hidden');
        $('copRuleName')?.focus();
      });
    });

    listEl.querySelectorAll('[data-del-rule]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!confirm('Remover esta regra de condomínio?')) return;
        try {
          const res = await api(`/api/condo-rules/${b.dataset.delRule}`, 'DELETE');
          state.condoRules = res.condoRules || [];
          renderCondoRulesList();
          toast('Regra removida.');
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  async function openCopilotModal(defaultTab = null) {
    try {
      const res = await api('/api/copilot/status');
      state.copilotState = res.copilot || state.copilotState;
      state.condoRules = res.condoRules || state.condoRules;
    } catch {}
    const c = state.copilotState || {};
    const f = c.features || {};
    if ($('copEnabled')) $('copEnabled').checked = c.enabled !== false;
    if ($('copPrimaryProvider')) $('copPrimaryProvider').value = c.primaryProvider === 'groq' ? 'groq' : 'gemini';
    if ($('copGeminiKey')) {
      $('copGeminiKey').value = '';
      $('copGeminiKey').placeholder = c.hasGeminiKey ? 'Chave Gemini salva (deixe vazio para manter)' : 'Cole sua chave AIza... (opcional se usar Groq)';
    }
    if ($('copGroqKey')) {
      $('copGroqKey').value = '';
      $('copGroqKey').placeholder = c.hasGroqKey ? 'Chave Groq salva (deixe vazio para manter)' : 'Cole sua chave gsk_... (opcional — ativa rotação automática)';
    }
    if ($('copFeatTranscribe')) $('copFeatTranscribe').checked = f.transcribe !== false;
    if ($('copFeatSuggest')) $('copFeatSuggest').checked = f.suggest !== false;
    if ($('copFeatImprove')) $('copFeatImprove').checked = f.improve !== false;
    if ($('copFeatSummarize')) $('copFeatSummarize').checked = f.summarize !== false;
    if ($('copFeatOccurrence')) $('copFeatOccurrence').checked = f.occurrence !== false;
    if ($('copFeatShift')) $('copFeatShift').checked = f.shiftSummary !== false;
    if ($('copFeatAsk')) $('copFeatAsk').checked = f.ask !== false;
    if ($('copFeatReadPhoto')) $('copFeatReadPhoto').checked = Boolean(f.readPhoto);
    if ($('copFeatRadar')) $('copFeatRadar').checked = f.radar !== false;
    if ($('copFeatRadarDraft')) $('copFeatRadarDraft').checked = f.radarDraft !== false;
    if ($('copFeatRadarAutoAudio')) $('copFeatRadarAutoAudio').checked = f.radarAutoAudio !== false;
    if ($('copFeatRadarIgnoreGroups')) $('copFeatRadarIgnoreGroups').checked = f.radarIgnoreGroups !== false;
    if ($('copRadarUrgentMin')) $('copRadarUrgentMin').value = String(c.radarUrgentMin || 2);
    if ($('copRadarNormalMin')) $('copRadarNormalMin').value = String(c.radarNormalMin || 5);
    if ($('copConfigMsg')) {
      $('copConfigMsg').textContent = '';
      $('copConfigMsg').className = 'account-feedback hidden';
    }

    renderCopilotUI();
    renderCondoRulesList();
    const initialTab = defaultTab || (!c.ready && isAdmin() ? 'config' : 'assist');
    switchCopilotTab(initialTab);
    $('copilotModal')?.classList.remove('hidden');
  }

  function showAiResultModal({ title, bodyHtml, copyText, ticketId = null, showOccurrenceBtn = false, suggestedPinNote = '', urgency = 'warn' }) {
    state.aiResultCtx = { copyText: copyText || '', ticketId, suggestedPinNote, urgency };
    $('aiResultTitle').textContent = title || 'Copiloto Interno';
    $('aiResultBody').innerHTML = bodyHtml;
    $('btnAiResultExtra')?.classList.toggle('hidden', !(showOccurrenceBtn && ticketId && state.copilotState?.features?.occurrence));
    $('btnAiResultPin')?.classList.toggle('hidden', !ticketId);
    $('aiResultModal')?.classList.remove('hidden');
  }

  async function runChatSummary(ticketId) {
    if (!ticketId) return;
    toast('✨ Copiloto analisando a conversa...');
    try {
      const res = await api('/api/copilot/summarize', 'POST', { ticketId });
      const r = res.result || {};
      const copyTxt = `Pedido: ${r.requested}\nRespondido: ${r.answered}\nPendente: ${r.pending}`;
      showAiResultModal({
        title: 'Resumo Rápido da Conversa',
        copyText: copyTxt,
        ticketId,
        showOccurrenceBtn: true,
        suggestedPinNote: r.suggestedPinNote || r.pending || r.requested,
        urgency: r.urgency || 'warn',
        bodyHtml: `
          <div class="cop-sum-block"><strong style="color:#86efac">O que foi pedido:</strong><br/>${esc(r.requested)}</div>
          <div class="cop-sum-block"><strong style="color:#bae6fd">Já respondido:</strong><br/>${esc(r.answered)}</div>
          <div class="cop-sum-block"><strong style="color:#fde68a">Pendente:</strong><br/>${esc(r.pending)}</div>
        `,
      });
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function runChatOccurrence(ticketId) {
    if (!ticketId) return;
    toast('📋 Gerando relatório formal de ocorrência...');
    try {
      const res = await api('/api/copilot/occurrence', 'POST', { ticketId });
      showAiResultModal({
        title: 'Relatório Formal de Ocorrência',
        copyText: res.report || '',
        ticketId,
        showOccurrenceBtn: false,
        suggestedPinNote: (res.report || '').slice(0, 180),
        urgency: 'warn',
        bodyHtml: `<div>${esc(res.report || '')}</div>`,
      });
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function runShiftBulletin() {
    toast('✨ Montando boletim de passagem de plantão...');
    try {
      const res = await api('/api/copilot/shift-summary', 'POST', {});
      const text = res.bulletin || '';
      if (!$('copilotModal')?.classList.contains('hidden')) {
        $('copShiftResult').textContent = text;
        $('copShiftResult').classList.remove('hidden');
        $('btnCopyShiftBulletin')?.classList.remove('hidden');
      } else {
        showAiResultModal({
          title: 'Boletim de Passagem de Plantão',
          copyText: text,
          bodyHtml: `<div>${esc(text)}</div>`,
        });
      }
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function runComposeAssist(ticketId, inputEl, btnEl, diplomatic = false) {
    if (!ticketId || !inputEl) return;
    const draft = inputEl.value.trim();
    const isImprove = draft.length > 0;
    const tone = diplomatic ? 'diplomatic' : 'normal';
    btnEl?.classList.add('loading');
    if (btnEl) btnEl.disabled = true;
    try {
      if (isImprove) {
        const res = await api('/api/copilot/improve', 'POST', { text: draft, tone, ticketId });
        if (res.improved) {
          inputEl.value = res.improved;
      autoResizeComposer(inputEl);
          inputEl.focus();
          toast(diplomatic ? '✨ Texto ajustado em tom diplomático! Revise e envie.' : '✨ Texto melhorado! Revise antes de enviar.');
        }
      } else {
        const res = await api('/api/copilot/suggest', 'POST', { ticketId, tone });
        if (res.suggestion) {
          inputEl.value = res.suggestion;
      autoResizeComposer(inputEl);
          inputEl.focus();
          toast(diplomatic ? '✨ Sugestão diplomática preenchida! Revise antes de enviar.' : '✨ Sugestão pronta na caixa! Revise e aperte Enter.');
        }
      }
    } catch (err) {
      toast(err.message, true);
    } finally {
      btnEl?.classList.remove('loading');
      if (btnEl) btnEl.disabled = false;
    }
  }

  $('btnTopCopilot')?.addEventListener('click', () => openCopilotModal());
  $('btnCloseCopilotModal')?.addEventListener('click', () => $('copilotModal')?.classList.add('hidden'));
  $('copilotModal')?.addEventListener('click', (e) => {
    if (e.target === $('copilotModal')) $('copilotModal').classList.add('hidden');
  });
  $('btnCopTabAssist')?.addEventListener('click', () => switchCopilotTab('assist'));
  $('btnCopTabRules')?.addEventListener('click', () => switchCopilotTab('rules'));
  $('btnCopTabConfig')?.addEventListener('click', () => switchCopilotTab('config'));
  $('btnPinShiftSummary')?.addEventListener('click', (e) => {
    e.stopPropagation();
    runShiftBulletin();
  });
  $('btnCopShiftBulletin')?.addEventListener('click', runShiftBulletin);
  $('btnCopyShiftBulletin')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('copShiftResult')?.textContent || '');
      toast('📋 Boletim de turno copiado!');
    } catch {}
  });

  $('btnCopAsk')?.addEventListener('click', async () => {
    const q = ($('copAskInput')?.value || '').trim();
    if (!q) return toast('Digite sua pergunta para o Copiloto.', true);
    const btn = $('btnCopAsk');
    btn.disabled = true;
    btn.textContent = 'Consultando...';
    try {
      const res = await api('/api/copilot/ask', 'POST', { question: q, ticketId: state.activeTicketId || null });
      $('copAskResult').textContent = res.answer || '';
      $('copAskResult').classList.remove('hidden');
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Perguntar';
    }
  });
  $('copAskInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('btnCopAsk')?.click();
    }
  });

  $('btnCopCancelRule')?.addEventListener('click', () => {
    $('copRuleId').value = '';
    $('copRuleName').value = '';
    $('copRuleKeywords').value = '';
    $('copRuleText').value = '';
    $('btnCopCancelRule')?.classList.add('hidden');
  });
  $('btnCopSaveRule')?.addEventListener('click', async () => {
    const id = $('copRuleId')?.value ? Number($('copRuleId').value) : null;
    const name = ($('copRuleName')?.value || '').trim();
    const keywords = ($('copRuleKeywords')?.value || '').trim();
    const rules_text = ($('copRuleText')?.value || '').trim();
    if (!name || !rules_text) return toast('Informe o nome do condomínio e as regras.', true);
    try {
      const res = await api('/api/condo-rules', 'POST', { id, name, keywords, rules_text });
      state.condoRules = res.condoRules || [];
      $('copRuleId').value = '';
      $('copRuleName').value = '';
      $('copRuleKeywords').value = '';
      $('copRuleText').value = '';
      $('btnCopCancelRule')?.classList.add('hidden');
      renderCondoRulesList();
      toast(`Regra de "${name}" salva no manual do Copiloto!`);
    } catch (err) {
      toast(err.message, true);
    }
  });

  $('btnCopSaveCfg')?.addEventListener('click', async () => {
    const msgEl = $('copConfigMsg');
    const payload = {
      enabled: Boolean($('copEnabled')?.checked),
      primaryProvider: $('copPrimaryProvider')?.value || 'gemini',
      features: {
        transcribe: Boolean($('copFeatTranscribe')?.checked),
        suggest: Boolean($('copFeatSuggest')?.checked),
        improve: Boolean($('copFeatImprove')?.checked),
        summarize: Boolean($('copFeatSummarize')?.checked),
        occurrence: Boolean($('copFeatOccurrence')?.checked),
        shiftSummary: Boolean($('copFeatShift')?.checked),
        ask: Boolean($('copFeatAsk')?.checked),
        readPhoto: Boolean($('copFeatReadPhoto')?.checked),
        radar: Boolean($('copFeatRadar')?.checked),
        radarDraft: Boolean($('copFeatRadarDraft')?.checked),
        radarAutoAudio: Boolean($('copFeatRadarAutoAudio')?.checked),
        radarIgnoreGroups: Boolean($('copFeatRadarIgnoreGroups')?.checked),
      },
      radarUrgentMin: Number($('copRadarUrgentMin')?.value || 2),
      radarNormalMin: Number($('copRadarNormalMin')?.value || 5),
    };
    const gk = ($('copGeminiKey')?.value || '').trim();
    const qk = ($('copGroqKey')?.value || '').trim();
    if (gk) payload.geminiApiKey = gk;
    if (qk) payload.groqApiKey = qk;
    try {
      const res = await api('/api/copilot/config', 'POST', payload);
      state.copilotState = res.copilot;
      if ($('copGeminiKey')) $('copGeminiKey').value = '';
      if ($('copGroqKey')) $('copGroqKey').value = '';
      renderCopilotUI();
      if (state.activeTicketId) renderMessages();
      if (msgEl) {
        msgEl.textContent = '✅ Configuração salva! Clique em "Testar Conexão" para validar a chave gratuita.';
        msgEl.className = 'account-feedback ok';
      }
      toast('Configuração do Copiloto salva!');
    } catch (err) {
      if (msgEl) {
        msgEl.textContent = err.message;
        msgEl.className = 'account-feedback err';
      }
      toast(err.message, true);
    }
  });

  $('btnCopClearGemini')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/copilot/config', 'POST', { geminiApiKey: '__CLEAR__' });
      state.copilotState = res.copilot;
      renderCopilotUI();
      toast('Chave Gemini removida.');
    } catch (err) {
      toast(err.message, true);
    }
  });

  $('btnCopClearGroq')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/copilot/config', 'POST', { groqApiKey: '__CLEAR__' });
      state.copilotState = res.copilot;
      renderCopilotUI();
      toast('Chave Groq removida.');
    } catch (err) {
      toast(err.message, true);
    }
  });

  $('btnCopTest')?.addEventListener('click', async () => {
    const msgEl = $('copConfigMsg');
    const btn = $('btnCopTest');
    btn.disabled = true;
    btn.textContent = 'Testando...';
    try {
      const res = await api('/api/copilot/test', 'POST', {});
      const prov = res.provider === 'groq' ? 'Groq Cloud (Grátis)' : 'Google Gemini (Grátis)';
      const mdlTxt = res.model ? ` — modelo ${res.model}` : '';
      if (msgEl) {
        msgEl.textContent = `✅ Conexão validada com sucesso via ${prov}${mdlTxt}! Copiloto pronto para uso.`;
        msgEl.className = 'account-feedback ok';
      }
      toast(`Copiloto conectado via ${prov}!`);
    } catch (err) {
      if (msgEl) {
        msgEl.textContent = `⚠️ ${err.message}`;
        msgEl.className = 'account-feedback err';
      }
      toast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '🔌 Testar Conexão';
    }
  });

  $('btnChatAiSummary')?.addEventListener('click', () => {
    if (!state.activeTicketId) return;
    if (state.copilotState?.features?.summarize) runChatSummary(state.activeTicketId);
    else runChatOccurrence(state.activeTicketId);
  });

  $('btnAiCompose')?.addEventListener('click', (e) => {
    if (!state.activeTicketId) return;
    runComposeAssist(state.activeTicketId, $('chatInput'), $('btnAiCompose'), Boolean(e.shiftKey));
  });
  $('btnAiCompose')?.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!state.activeTicketId) return;
    runComposeAssist(state.activeTicketId, $('chatInput'), $('btnAiCompose'), true);
  });

  $('btnCloseAiResult')?.addEventListener('click', () => $('aiResultModal')?.classList.add('hidden'));
  $('aiResultModal')?.addEventListener('click', (e) => {
    if (e.target === $('aiResultModal')) $('aiResultModal').classList.add('hidden');
  });
  $('btnAiResultCopy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.aiResultCtx?.copyText || '');
      toast('📋 Copiado para a área de transferência!');
    } catch {}
  });
  $('btnAiResultExtra')?.addEventListener('click', () => {
    if (state.aiResultCtx?.ticketId) runChatOccurrence(state.aiResultCtx.ticketId);
  });
  $('btnAiResultPin')?.addEventListener('click', () => {
    const ctx = state.aiResultCtx;
    if (!ctx?.ticketId) return;
    $('aiResultModal')?.classList.add('hidden');
    openPinModalManual();
    state.pinDraft.selectedTicketIds.add(Number(ctx.ticketId));
    setPinDraftPriority(ctx.urgency || 'warn');
    if ($('pinNoteInput') && ctx.suggestedPinNote) $('pinNoteInput').value = ctx.suggestedPinNote;
    syncPinTargetUI();
  });

  // --- RADAR INTELIGENTE DE ANTECIPAÇÃO (SEM RESPOSTA + RESPOSTA PRONTA) ---
  function formatWaitDuration(sinceMs) {
    const ts = Number(sinceMs || 0);
    if (!ts) return '';
    const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (mins < 1) return 'agora';
    if (mins < 60) return `${mins} min`;
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem ? `${hrs}h${rem}m` : `${hrs}h`;
  }

  function getWaitingRadarTickets() {
    const validIds = new Set(state.allTickets.map((t) => t.id));
    const list = [];
    for (const [tidStr, r] of Object.entries(state.radarMap || {})) {
      const tid = Number(tidStr);
      if (!r || !r.needs_reply || !validIds.has(tid)) continue;
      const ticket = state.allTickets.find((t) => t.id === tid);
      if (ticket) list.push({ ticket, radar: r });
    }
    const urgRank = { urgent: 0, warn: 1, normal: 2, none: 3 };
    list.sort((a, b) => {
      const ua = urgRank[a.radar.urgency] ?? 2;
      const ub = urgRank[b.radar.urgency] ?? 2;
      if (ua !== ub) return ua - ub;
      return (a.radar.waiting_since || 0) - (b.radar.waiting_since || 0);
    });
    return list;
  }

  function getTicketRadarClass(ticket) {
    const r = state.radarMap?.[ticket?.id];
    if (!r || !r.needs_reply) return '';
    if (r.urgency === 'urgent') return 'radar-urg-urgent';
    if (r.urgency === 'warn') return 'radar-urg-warn';
    return 'radar-urg-normal';
  }

  function buildTicketRadarRowHtml(ticket) {
    const r = state.radarMap?.[ticket?.id];
    if (!r) return '';
    if (r.status === 'analyzing') {
      return `<div class="ticket-radar-row"><span class="ticket-radar-badge is-analyzing">✨ Analisando...</span></div>`;
    }
    if (r.needs_reply) {
      const urgCls = r.urgency === 'urgent' ? 'urg-urgent' : r.urgency === 'warn' ? 'urg-warn' : 'urg-normal';
      const waitTxt = formatWaitDuration(r.waiting_since || ticket.last_message_at);
      const label = `${r.cat_icon || '⚡'} ${r.category || 'Atenção'}${waitTxt ? ` · ${waitTxt}` : ''}`;
      const sum = r.summary ? `<span class="ticket-radar-sum" title="${esc(r.summary)}">${esc(r.summary)}</span>` : '';
      return `<div class="ticket-radar-row"><span class="ticket-radar-badge ${urgCls}">${esc(label)}</span>${sum}</div>`;
    }
    if (r.category === 'Sem pendência' && Date.now() - Number(r.updated_at || 0) < 6 * 60 * 60 * 1000) {
      return `<div class="ticket-radar-row"><span class="ticket-radar-badge is-ok">✓ Sem pendência</span></div>`;
    }
    return '';
  }

  function renderRadarUI() {
    const cop = state.copilotState || {};
    const radarEnabled = Boolean(cop.ready && cop.features?.radar !== false);
    const waitingAll = getWaitingRadarTickets();
    const waitingInSession = waitingAll.filter(
      ({ ticket }) => state.sessionFilter === 'all' || ticket.session_name === state.sessionFilter
    );
    const urgentCount = waitingAll.filter(({ radar }) => radar.urgency === 'urgent').length;

    const topBtn = $('btnTopRadar');
    const topLbl = $('topRadarLabel');
    if (topBtn && topLbl) {
      topBtn.classList.toggle('hidden', waitingAll.length === 0);
      topBtn.classList.toggle('is-urgent', urgentCount > 0);
      topBtn.classList.toggle('is-active', state.chatFilter === 'waiting');
      topLbl.textContent =
        urgentCount > 0
          ? `${waitingAll.length} sem resposta (${urgentCount} urgente${urgentCount > 1 ? 's' : ''})`
          : `${waitingAll.length} sem resposta`;
    }

    const filterCnt = $('waitingFilterCount');
    if (filterCnt) {
      filterCnt.textContent = String(waitingInSession.length);
      filterCnt.classList.toggle('hidden', waitingInSession.length === 0);
    }

    const bar = $('radarBar');
    const pillsEl = $('radarBarPills');
    if (bar && pillsEl) {
      const showBar = radarEnabled && waitingAll.length > 0;
      bar.classList.toggle('hidden', !showBar);
      if (showBar) {
        pillsEl.innerHTML = waitingAll
          .slice(0, 12)
          .map(({ ticket, radar }) => {
            const dot = radar.urgency === 'urgent' ? '🔴' : radar.urgency === 'warn' ? '🟡' : '🔵';
            const cls = radar.urgency === 'urgent' ? 'urg-urgent' : radar.urgency === 'warn' ? 'urg-warn' : '';
            const shortName = displayContactName(ticket).split('—')[0].trim().slice(0, 22);
            const waitTxt = formatWaitDuration(radar.waiting_since || ticket.last_message_at);
            return `<button type="button" class="radar-pill-item ${cls}" data-radar-jump="${ticket.id}" title="${esc(radar.summary || displayContactName(ticket))}">
              <span>${dot}</span>
              <strong>${esc(shortName)}</strong>
              <span class="radar-pill-wait">· ${esc(radar.category || 'Atenção')}${waitTxt ? ` (${esc(waitTxt)})` : ''}</span>
            </button>`;
          })
          .join('');
        pillsEl.querySelectorAll('[data-radar-jump]').forEach((btn) => {
          btn.addEventListener('click', () => jumpToTicketFromRadar(Number(btn.dataset.radarJump)));
        });
      }
    }
  }

  function jumpToTicketFromRadar(ticketId) {
    const tk = state.allTickets.find((x) => x.id === ticketId);
    if (!tk) return;
    switchView('inbox');
    if (state.splitMode) {
      const idx = state.splitPanes.findIndex((p) => p.session === tk.session_name);
      const targetIdx = idx >= 0 ? idx : 0;
      state.splitPanes[targetIdx].session = tk.session_name;
      selectSplitTicket(targetIdx, tk.id, false);
    } else {
      if (state.sessionFilter !== 'all' && state.sessionFilter !== tk.session_name) {
        state.sessionFilter = 'all';
      }
      state.chatFilter = 'all';
      document.querySelectorAll('.filter-pill').forEach((b) => b.classList.toggle('active', b.dataset.chatFilter === 'all'));
      refilterTickets();
      selectTicket(tk.id, false);
    }
  }

  function renderSingleChatRadar() {
    const tid = state.activeTicketId;
    const r = tid ? state.radarMap[tid] : null;
    const extractBar = $('radarExtractBar');
    const chipsEl = $('radarExtractChips');
    const draftBar = $('radarDraftBar');

    if (!extractBar || !draftBar) return;

    const hasExtracted = Boolean(r && Array.isArray(r.extracted) && r.extracted.length > 0);
    const showExtract = Boolean(r && (hasExtracted || r.needs_reply));
    extractBar.classList.toggle('hidden', !showExtract);
    if (showExtract && chipsEl) {
      chipsEl.innerHTML = hasExtracted
        ? r.extracted
            .map(
              (it) =>
                `<button type="button" class="radar-data-chip" data-radar-copy="${esc(it.value)}" title="Clique para copiar">📋 <em>${esc(it.label)}:</em> <strong>${esc(it.value)}</strong></button>`
            )
            .join('')
        : `<span class="ticket-radar-badge ${r.urgency === 'urgent' ? 'urg-urgent' : r.urgency === 'warn' ? 'urg-warn' : 'urg-normal'}">${esc(r.cat_icon || '⚡')} ${esc(r.category || 'Atenção')}</span><span class="ticket-radar-sum">${esc(r.summary || '')}</span>`;
      chipsEl.querySelectorAll('[data-radar-copy]').forEach((chip) => {
        chip.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(chip.dataset.radarCopy || '');
            toast(`📋 Copiado: ${chip.dataset.radarCopy}`);
          } catch {}
        });
      });
      $('btnRadarPin')?.classList.toggle('hidden', !r.pin_suggestion && !r.summary);
      $('btnRadarDismiss')?.classList.toggle('hidden', !r.needs_reply);
    }

    const calm = Boolean(tid && state.radarCalmTone[tid]);
    const draftTxt = r ? (calm ? r.draft_calm || r.draft_normal : r.draft_normal || r.draft_calm) : '';
    const dismissed = Boolean(r && state.radarDraftDismissed[tid] === (r.last_msg_wa_id || '1'));
    const showDraft = Boolean(r && r.needs_reply && draftTxt && !dismissed);
    draftBar.classList.toggle('hidden', !showDraft);
    if (showDraft) {
      if ($('radarDraftText')) $('radarDraftText').textContent = draftTxt;
      const ruleEl = $('radarDraftRule');
      if (ruleEl) {
        ruleEl.textContent = r.condo_rule_matched ? `📖 ${r.condo_rule_matched}` : '';
        ruleEl.classList.toggle('hidden', !r.condo_rule_matched);
      }
      if ($('btnRadarToggleTone')) {
        $('btnRadarToggleTone').textContent = calm ? '↩️ Versão padrão' : '🕊️ Mais diplomática';
        $('btnRadarToggleTone').classList.toggle('hidden', !(r.draft_calm && r.draft_normal && r.draft_calm !== r.draft_normal));
      }
    }
  }

  function openPinFromRadar(ticketId) {
    const r = state.radarMap[ticketId];
    if (!ticketId) return;
    openPinModalManual();
    state.pinDraft.selectedTicketIds.add(Number(ticketId));
    setPinDraftPriority(r?.urgency === 'urgent' ? 'urgent' : r?.urgency === 'warn' ? 'warn' : 'normal');
    if ($('pinNoteInput') && (r?.pin_suggestion || r?.summary)) {
      $('pinNoteInput').value = r.pin_suggestion || r.summary;
    }
    syncPinTargetUI();
  }

  async function dismissRadarForTicket(ticketId) {
    if (!ticketId) return;
    try {
      const res = await api('/api/copilot/radar/dismiss', 'POST', { ticketId });
      if (res.radar) state.radarMap[ticketId] = res.radar;
      renderRadarUI();
      renderTicketsList();
      if (state.activeTicketId === ticketId) renderSingleChatRadar();
      if (state.splitMode) renderSplitPanes(false);
      toast('✓ Conversa marcada sem pendência no Radar.');
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function runManualRadarForTicket(ticketId, btnEl = null) {
    if (!ticketId) return;
    const origTxt = btnEl?.textContent || '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '⏳';
    }
    toast('⚡ Radar IA analisando a conversa...');
    try {
      const res = await api('/api/copilot/radar/analyze', 'POST', { ticketId });
      if (res.radar) {
        delete state.radarDraftDismissed[ticketId];
        state.radarMap[ticketId] = res.radar;
      }
      renderRadarUI();
      renderTicketsList();
      if (state.activeTicketId === ticketId) renderSingleChatRadar();
      if (state.splitMode) renderSplitPanes(false);
      toast(res.radar?.needs_reply ? `⚡ Radar pronto: ${res.radar.category}!` : '✅ Conversa sem pendências no Radar.');
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origTxt;
      }
    }
  }

  async function runRadarScanUnread(btnEl = null) {
    const origTxt = btnEl?.textContent || '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '⏳ Varrendo...';
    }
    toast('⚡ Radar IA analisando conversas pendentes...');
    try {
      const res = await api('/api/copilot/radar/scan-unread', 'POST', { limit: 6 });
      (res.items || []).forEach((r) => {
        if (r && r.ticket_id) state.radarMap[Number(r.ticket_id)] = r;
      });
      renderRadarUI();
      refilterTickets();
      if (state.activeTicketId) renderSingleChatRadar();
      if (state.splitMode) renderSplitPanes(false);
      const msg =
        res.scanned === 0
          ? '✅ Nenhuma conversa aguardando resposta encontrada.'
          : `⚡ Varredura concluída: ${res.scanned} analisada(s), ${res.waitingCount} aguardando resposta!`;
      if ($('copScanResult')) {
        $('copScanResult').textContent = msg;
        $('copScanResult').classList.remove('hidden');
      }
      toast(msg);
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origTxt;
      }
    }
  }

  $('btnTopRadar')?.addEventListener('click', () => {
    switchView('inbox');
    if (state.splitMode) {
      const first = getWaitingRadarTickets()[0];
      if (first) jumpToTicketFromRadar(first.ticket.id);
      return;
    }
    state.chatFilter = state.chatFilter === 'waiting' ? 'all' : 'waiting';
    document.querySelectorAll('.filter-pill').forEach((b) => b.classList.toggle('active', b.dataset.chatFilter === state.chatFilter));
    refilterTickets();
    renderRadarUI();
  });
  $('btnRadarScanBar')?.addEventListener('click', (e) => runRadarScanUnread(e.currentTarget));
  $('btnCopScanRadar')?.addEventListener('click', (e) => runRadarScanUnread(e.currentTarget));
  $('btnChatAiRadar')?.addEventListener('click', (e) => {
    if (state.activeTicketId) runManualRadarForTicket(state.activeTicketId, e.currentTarget);
  });
  $('btnRadarPin')?.addEventListener('click', () => {
    if (state.activeTicketId) openPinFromRadar(state.activeTicketId);
  });
  $('btnRadarDismiss')?.addEventListener('click', () => {
    if (state.activeTicketId) dismissRadarForTicket(state.activeTicketId);
  });
  $('btnRadarUseDraft')?.addEventListener('click', () => {
    const tid = state.activeTicketId;
    const r = tid ? state.radarMap[tid] : null;
    if (!r) return;
    const calm = Boolean(state.radarCalmTone[tid]);
    const txt = calm ? r.draft_calm || r.draft_normal : r.draft_normal || r.draft_calm;
    if (txt && $('chatInput')) {
      $('chatInput').value = txt;
      autoResizeComposer($('chatInput'));
      $('chatInput').focus();
      toast('✨ Resposta inserida! Revise e aperte Enter para enviar.');
    }
  });
  $('btnRadarToggleTone')?.addEventListener('click', () => {
    if (!state.activeTicketId) return;
    state.radarCalmTone[state.activeTicketId] = !state.radarCalmTone[state.activeTicketId];
    renderSingleChatRadar();
  });
  $('btnRadarRefresh')?.addEventListener('click', (e) => {
    if (state.activeTicketId) runManualRadarForTicket(state.activeTicketId, e.currentTarget);
  });
  $('btnRadarCloseDraft')?.addEventListener('click', () => {
    const tid = state.activeTicketId;
    const r = tid ? state.radarMap[tid] : null;
    if (tid && r) state.radarDraftDismissed[tid] = r.last_msg_wa_id || '1';
    renderSingleChatRadar();
  });

  // Live wait-minute ticker every 30s when there are chats waiting in Radar
  setInterval(() => {
    if (getWaitingRadarTickets().length > 0) {
      renderRadarUI();
      if (!state.splitMode) renderTicketsList();
      else renderSplitListsOnly();
    }
  }, 30000);

  // --- GLOBAL CONTROLS ---
  function fmtBytesMB(b) {
    const n = Number(b || 0);
    if (!n) return '0 MB';
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function renderUpdateUI() {
    const u = state.updateState || {};
    const curVer = u.currentVersion ? `v${u.currentVersion}` : 'v1.1.0';
    if ($('accountVersionBadge')) $('accountVersionBadge').textContent = curVer;
    if ($('updCurVersion')) $('updCurVersion').textContent = curVer;

    // Topbar update pill: visible whenever an update is available, downloading, verifying, or ready
    const topBtn = $('btnTopUpdate');
    const topTxt = $('btnTopUpdateText');
    const showTop = ['available', 'downloading', 'verifying', 'ready'].includes(u.status);
    if (topBtn) topBtn.classList.toggle('hidden', !showTop);
    if (topTxt && showTop) {
      if (u.status === 'downloading') topTxt.textContent = `Baixando ${u.progress || 0}%`;
      else if (u.status === 'verifying') topTxt.textContent = 'Verificando...';
      else if (u.status === 'ready') topTxt.textContent = `Instalar v${u.latestVersion}`;
      else topTxt.textContent = `Atualizar v${u.latestVersion}`;
    }

    if ($('accountUpdateSub')) {
      if (u.status === 'available') $('accountUpdateSub').textContent = `Nova versão v${u.latestVersion} disponível!`;
      else if (u.status === 'ready') $('accountUpdateSub').textContent = `v${u.latestVersion} baixada e pronta para instalar!`;
      else if (u.status === 'up-to-date') $('accountUpdateSub').textContent = 'Sistema atualizado na versão mais recente.';
      else if (u.githubRepo) $('accountUpdateSub').textContent = `Canal GitHub: ${u.githubRepo}`;
      else $('accountUpdateSub').textContent = 'Configure o repositório GitHub para atualizar com 1 clique.';
    }

    // Update modal details
    const card = $('updStatusCard');
    if (card) {
      card.className = 'upd-status-card';
      if (u.status === 'available' || u.status === 'downloading' || u.status === 'verifying') card.classList.add('is-available');
      else if (u.status === 'ready' || u.status === 'installing') card.classList.add('is-ready');
      else if (u.status === 'error') card.classList.add('is-error');
    }

    const iconEl = $('updStatusIcon');
    const titleEl = $('updStatusTitle');
    const subEl = $('updStatusSub');
    if (iconEl && titleEl && subEl) {
      switch (u.status) {
        case 'checking':
          iconEl.textContent = '🔄';
          titleEl.textContent = 'Verificando novas versões no GitHub...';
          subEl.textContent = u.githubRepo ? `Consultando ${u.githubRepo}` : 'Aguarde um instante.';
          break;
        case 'available':
          iconEl.textContent = '🚀';
          titleEl.textContent = `Nova versão disponível: v${u.latestVersion}`;
          subEl.textContent = `${u.assetName || 'Instalador Windows'}${u.assetSize ? ` (${fmtBytesMB(u.assetSize)})` : ''}${u.hasSha256 ? ' • SHA-256 verificado' : ''}`;
          break;
        case 'downloading':
          iconEl.textContent = '⬇️';
          titleEl.textContent = `Baixando CentralZap 24h v${u.latestVersion}...`;
          subEl.textContent = `${fmtBytesMB(u.downloadedBytes)} de ${fmtBytesMB(u.totalBytes)}`;
          break;
        case 'verifying':
          iconEl.textContent = '🛡️';
          titleEl.textContent = 'Verificando integridade do instalador...';
          subEl.textContent = 'Conferindo assinatura e checksum SHA-256 antes de liberar a instalação.';
          break;
        case 'ready':
          iconEl.textContent = '✅';
          titleEl.textContent = `Versão v${u.latestVersion} pronta para instalar!`;
          subEl.textContent = 'Clique em "Instalar e Reiniciar Agora" para atualizar automaticamente mantendo todos os dados.';
          break;
        case 'installing':
          iconEl.textContent = '⚙️';
          titleEl.textContent = `Instalando v${u.latestVersion}...`;
          subEl.textContent = 'O CentralZap 24h vai fechar rapidamente, aplicar a atualização e reabrir sozinho.';
          break;
        case 'up-to-date':
          iconEl.textContent = '✅';
          titleEl.textContent = 'Seu CentralZap 24h já está na última versão!';
          subEl.textContent = `Versão atual: ${curVer}${u.lastCheckedAt ? ` • Verificado em ${fmtDateTimeShort(u.lastCheckedAt)}` : ''}`;
          break;
        case 'error':
          iconEl.textContent = '⚠️';
          titleEl.textContent = 'Não foi possível concluir a verificação/download';
          subEl.textContent = u.error || 'Verifique a conexão com a internet ou a configuração do repositório.';
          break;
        default:
          iconEl.textContent = '☁️';
          titleEl.textContent = u.githubRepo ? 'Pronto para verificar atualizações' : 'Canal de atualizações não configurado';
          subEl.textContent = u.githubRepo
            ? `Repositório: ${u.githubRepo} — clique em "Verificar Agora".`
            : 'Informe o repositório GitHub (ex.: foxprotege/centralzap-24h) abaixo para ativar atualizações automáticas igual ao ID Pulse.';
      }
    }

    const showProg = u.status === 'downloading' || u.status === 'verifying';
    $('updProgressWrap')?.classList.toggle('hidden', !showProg);
    if ($('updProgressFill')) $('updProgressFill').style.width = `${Math.min(100, Math.max(0, Number(u.progress || 0)))}%`;
    if ($('updProgressLabel')) {
      $('updProgressLabel').textContent =
        u.status === 'verifying'
          ? 'Verificando SHA-256...'
          : `${u.progress || 0}% — ${fmtBytesMB(u.downloadedBytes)} / ${fmtBytesMB(u.totalBytes)}`;
    }

    const hasNotes = Boolean(u.releaseNotes && ['available', 'downloading', 'verifying', 'ready', 'up-to-date'].includes(u.status));
    $('updNotesBox')?.classList.toggle('hidden', !hasNotes);
    if ($('updNotesText') && hasNotes) $('updNotesText').textContent = u.releaseNotes;

    const admin = isAdmin();
    $('updConfigSection')?.classList.toggle('hidden', !admin);
    if ($('btnUpdCheck')) $('btnUpdCheck').disabled = ['checking', 'downloading', 'verifying', 'installing'].includes(u.status);
    $('btnUpdDownload')?.classList.toggle('hidden', !(admin && u.status === 'available'));
    $('btnUpdInstall')?.classList.toggle('hidden', !(admin && u.readyToInstall && u.status === 'ready'));
    $('btnUpdClearToken')?.classList.toggle('hidden', !u.hasToken);
  }

  async function openUpdateModal(autoCheck = false) {
    $('accountModal')?.classList.add('hidden');
    try {
      const res = await api('/api/update/status');
      state.updateState = res.update || state.updateState;
    } catch {}
    const u = state.updateState || {};
    if ($('updRepoInput')) $('updRepoInput').value = u.githubRepo || '';
    if ($('updTokenInput')) {
      $('updTokenInput').value = '';
      $('updTokenInput').placeholder = u.hasToken ? 'Token salvo (deixe vazio para manter)' : 'Deixe vazio se o repositório for público';
    }
    if ($('updAutoCheck')) $('updAutoCheck').checked = u.autoCheck !== false;
    renderUpdateUI();
    $('updateModal')?.classList.remove('hidden');
    if (autoCheck && u.githubRepo && !['downloading', 'verifying', 'ready', 'installing'].includes(u.status)) {
      triggerUpdateCheck();
    }
  }

  async function triggerUpdateCheck() {
    try {
      const res = await api('/api/update/check', 'POST', {});
      state.updateState = res.update;
      renderUpdateUI();
    } catch (err) {
      toast(err.message, true);
    }
  }

  $('btnTopUpdate')?.addEventListener('click', () => openUpdateModal(false));
  $('btnOpenUpdateModal')?.addEventListener('click', () => openUpdateModal(false));
  $('btnCloseUpdateModal')?.addEventListener('click', () => $('updateModal')?.classList.add('hidden'));
  $('updateModal')?.addEventListener('click', (e) => {
    if (e.target === $('updateModal')) $('updateModal').classList.add('hidden');
  });
  $('btnUpdCheck')?.addEventListener('click', triggerUpdateCheck);
  $('btnUpdDownload')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/update/download', 'POST', {});
      state.updateState = res.update;
      renderUpdateUI();
    } catch (err) {
      toast(err.message, true);
    }
  });
  $('btnUpdInstall')?.addEventListener('click', async () => {
    const ver = state.updateState?.latestVersion || '';
    if (!confirm(`Instalar o CentralZap 24h v${ver} agora?\n\nO programa vai fechar por alguns segundos, aplicar a atualização e abrir novamente automaticamente. Nenhuma conversa ou sessão do WhatsApp será perdida.`)) {
      return;
    }
    try {
      await api('/api/update/install', 'POST', {});
      toast('🚀 Aplicando atualização... o CentralZap 24h vai reiniciar automaticamente!');
      showUpdateRestartOverlay(ver);
    } catch (err) {
      toast(err.message, true);
    }
  });
  $('btnUpdClearToken')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/update/config', 'POST', { githubToken: '__CLEAR__' });
      state.updateState = res.update;
      renderUpdateUI();
      toast('Token GitHub removido.');
    } catch (err) {
      toast(err.message, true);
    }
  });
  $('btnUpdSaveCfg')?.addEventListener('click', async () => {
    const githubRepo = ($('updRepoInput')?.value || '').trim();
    const githubToken = ($('updTokenInput')?.value || '').trim();
    const autoCheck = Boolean($('updAutoCheck')?.checked);
    const payload = { githubRepo, autoCheck };
    if (githubToken) payload.githubToken = githubToken;
    try {
      const res = await api('/api/update/config', 'POST', payload);
      state.updateState = res.update;
      if ($('updTokenInput')) $('updTokenInput').value = '';
      renderUpdateUI();
      toast('Configuração de atualizações salva!');
      if (githubRepo) await triggerUpdateCheck();
    } catch (err) {
      toast(err.message, true);
    }
  });

  // --- VOICE CALLS (Full-duplex WhatsApp WebSocket PCM 16kHz Bridge) ---
  const ICON_PHONE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';
  const ICON_PHONE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="23" y1="1" x2="1" y2="23"/></svg>';
  const ICON_MIC_OFF = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>';

  let callRingTimer = null;
  let callUiTimer = null;
  let callWs = null;
  let callWsSession = '';
  let callPlayCtx = null;
  let callNextPlayTime = 0;
  let callCapCtx = null;
  let callCapStream = null;
  let callCapNode = null;
  let callCapSrc = null;

  function playRingChime() {
    if (!state.soundOn) return;
    try {
      const ctx = audioCtx || (audioCtx = new (window.AudioContext || window.webkitAudioContext)());
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const t = ctx.currentTime;
      for (const [freq, start, dur] of [[659.25, 0, 0.28], [523.25, 0.34, 0.36]]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(freq, t + start);
        g.gain.setValueAtTime(0.001, t + start);
        g.gain.exponentialRampToValueAtTime(0.14, t + start + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, t + start + dur);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t + start);
        o.stop(t + start + dur + 0.02);
      }
    } catch {}
  }

  function startCallRingtone() {
    if (callRingTimer) return;
    playRingChime();
    callRingTimer = setInterval(playRingChime, 2400);
  }

  function stopCallRingtone() {
    if (callRingTimer) {
      clearInterval(callRingTimer);
      callRingTimer = null;
    }
  }

  function downsampleFloat32ToInt16(input, inRate, outRate = 16000) {
    if (inRate === outRate) {
      const out = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      return out;
    }
    const ratio = inRate / outRate;
    const outLen = Math.max(1, Math.round(input.length / ratio));
    const out = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = input[idx] || 0;
      const s1 = input[Math.min(input.length - 1, idx + 1)] || s0;
      const s = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  function stopCallAudioBridge() {
    callWsSession = '';
    if (callWs) {
      try { callWs.close(); } catch {}
      callWs = null;
    }
    if (callCapNode) {
      try { callCapNode.disconnect(); } catch {}
      callCapNode = null;
    }
    if (callCapSrc) {
      try { callCapSrc.disconnect(); } catch {}
      callCapSrc = null;
    }
    if (callCapStream) {
      callCapStream.getTracks().forEach((t) => t.stop());
      callCapStream = null;
    }
    if (callCapCtx) {
      try { callCapCtx.close().catch(() => {}); } catch {}
      callCapCtx = null;
    }
    if (callPlayCtx) {
      try { callPlayCtx.close().catch(() => {}); } catch {}
      callPlayCtx = null;
    }
    callNextPlayTime = 0;
  }

  function ensureCallPlayContext() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!callPlayCtx || callPlayCtx.state === 'closed') {
      try { callPlayCtx = new AC({ sampleRate: 16000 }); } catch { callPlayCtx = new AC(); }
      callNextPlayTime = 0;
    }
    if (callPlayCtx.state === 'suspended') {
      callPlayCtx.resume().catch(() => {});
    }
    return callPlayCtx;
  }

  async function startCallAudioBridge(sessionName) {
    if (!sessionName) return;
    if (callWs && callWsSession === sessionName && callWs.readyState <= 1) {
      ensureCallPlayContext();
      return;
    }
    stopCallAudioBridge();
    callWsSession = sessionName;

    ensureCallPlayContext();

    const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${wsProto}//${location.host}/ws/call?session=${encodeURIComponent(sessionName)}`);
    ws.binaryType = 'arraybuffer';
    callWs = ws;

    ws.onmessage = (ev) => {
      if (!(ev.data instanceof ArrayBuffer) || ev.data.byteLength < 2) return;
      const playCtx = ensureCallPlayContext();
      if (!playCtx) return;
      const int16 = new Int16Array(ev.data);
      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;
      try {
        const audioBuf = playCtx.createBuffer(1, float32.length, 16000);
        audioBuf.getChannelData(0).set(float32);
        const src = playCtx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(playCtx.destination);
        const now = playCtx.currentTime;
        if (callNextPlayTime < now || callNextPlayTime - now > 0.35) {
          callNextPlayTime = now + 0.06;
        }
        src.start(callNextPlayTime);
        callNextPlayTime += audioBuf.duration;
      } catch {}
    };

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      toast('Microfone indisponível para áudio da ligação.', true);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      if (callWs !== ws) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      callCapStream = stream;
      const CapAC = window.AudioContext || window.webkitAudioContext;
      callCapCtx = new CapAC();
      if (callCapCtx.state === 'suspended') callCapCtx.resume().catch(() => {});
      callCapSrc = callCapCtx.createMediaStreamSource(stream);
      callCapNode = callCapCtx.createScriptProcessor(2048, 1, 1);

      let pending = [];
      let lastMeterAt = 0;
      callCapNode.onaudioprocess = (e) => {
        if (callWs !== ws || ws.readyState !== WebSocket.OPEN) return;
        const input = e.inputBuffer.getChannelData(0);
        const isActiveNow = state.activeCall?.status === 'active';
        const now = performance.now();
        if (now - lastMeterAt >= 90) {
          lastMeterAt = now;
          let sumSq = 0;
          for (let i = 0; i < input.length; i += 4) sumSq += input[i] * input[i];
          const rms = Math.sqrt(sumSq / Math.max(1, Math.floor(input.length / 4)));
          const bar = document.querySelector('#callWidget .call-mic-meter > i');
          if (bar) bar.style.width = `${!isActiveNow || state.activeCall?.muted ? 0 : Math.min(100, Math.round(rms * 380))}%`;
        }
        if (!isActiveNow || state.activeCall?.muted) {
          pending = [];
          return;
        }
        const chunk16 = downsampleFloat32ToInt16(input, callCapCtx.sampleRate, 16000);
        for (let i = 0; i < chunk16.length; i++) pending.push(chunk16[i]);
        while (pending.length >= 1600) {
          const slice = pending.splice(0, 1600);
          ws.send(new Int16Array(slice).buffer);
        }
      };
      callCapSrc.connect(callCapNode);
      const silentGain = callCapCtx.createGain();
      silentGain.gain.value = 0;
      callCapNode.connect(silentGain);
      silentGain.connect(callCapCtx.destination);
    } catch (err) {
      toast(friendlyMicError(err), true);
    }
  }

  function formatCallDuration(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function renderCallWidget() {
    const el = $('callWidget');
    if (!el) return;
    if (callUiTimer) {
      clearInterval(callUiTimer);
      callUiTimer = null;
    }
    const call = state.activeCall;
    if (!call || call.status === 'ended') {
      el.classList.add('hidden');
      el.classList.remove('is-ringing');
      el.innerHTML = '';
      return;
    }

    const isRingingIn = call.status === 'ringing_in';
    const isActive = call.status === 'active';
    const statusLabel = isRingingIn
      ? 'Ligação recebida...'
      : call.status === 'ringing_out'
        ? 'Chamando...'
        : call.status === 'calling'
          ? 'Ligando...'
          : call.muted
            ? 'Em ligação (mudo)'
            : 'Em ligação';

    const initials = (call.contactName || '?').slice(0, 2).toUpperCase();
    const avatarHtml = call.avatarUrl ? `<img src="${esc(call.avatarUrl)}" alt="" />` : esc(initials);
    const timerStart = call.connectedAt || call.startedAt || Date.now();

    el.classList.remove('hidden');
    el.classList.toggle('is-ringing', isRingingIn);
    el.innerHTML = `
      <div class="call-widget-head">
        <div class="call-widget-avatar">${avatarHtml}</div>
        <div class="call-widget-meta">
          <div class="call-widget-name">${esc(call.contactName || call.contactPhone || 'Contato')}</div>
          <div class="call-widget-sub">${esc(call.sessionLabel || call.sessionName)} • ${esc(call.contactPhone || 'WhatsApp')}</div>
        </div>
      </div>
      <div class="call-widget-status">
        <span>${esc(statusLabel)}</span>
        ${isActive ? '<div class="call-mic-meter" title="Nível do microfone"><i></i></div>' : ''}
        <span id="callWidgetTimer" class="call-widget-timer">${isActive ? formatCallDuration(Date.now() - timerStart) : '•••'}</span>
      </div>
      <div class="call-widget-actions">
        ${isRingingIn ? `<button id="btnCallAnswer" type="button" class="call-act-btn answer" title="Atender ligação">${ICON_PHONE}</button>` : ''}
        ${!isRingingIn ? `<button id="btnCallMute" type="button" class="call-act-btn mute ${call.muted ? 'is-muted' : ''}" title="${call.muted ? 'Ativar microfone' : 'Mutar microfone'}">${call.muted ? ICON_MIC_OFF : ICON_MIC}</button>` : ''}
        <button id="btnCallHangup" type="button" class="call-act-btn hangup" title="${isRingingIn ? 'Recusar ligação' : 'Encerrar ligação'}">${ICON_PHONE_OFF}</button>
      </div>
      ${call.isVideo ? '<div class="call-widget-note">Chamada de vídeo recebida — será atendida somente com áudio.</div>' : ''}
    `;

    if (isActive) {
      callUiTimer = setInterval(() => {
        const tEl = $('callWidgetTimer');
        if (tEl) tEl.textContent = formatCallDuration(Date.now() - timerStart);
      }, 1000);
    }

    $('btnCallAnswer')?.addEventListener('click', async () => {
      ensureCallPlayContext();
      try {
        await api('/api/calls/accept', 'POST', { sessionName: call.sessionName, callId: call.callId });
      } catch (err) {
        toast(err.message || 'Falha ao atender ligação.', true);
      }
    });
    $('btnCallMute')?.addEventListener('click', async () => {
      try {
        await api('/api/calls/mute', 'POST', { sessionName: call.sessionName, callId: call.callId, muted: !call.muted });
      } catch (err) {
        toast(err.message || 'Falha ao mutar microfone.', true);
      }
    });
    $('btnCallHangup')?.addEventListener('click', async () => {
      try {
        const ep = isRingingIn ? '/api/calls/reject' : '/api/calls/end';
        await api(ep, 'POST', { sessionName: call.sessionName, callId: call.callId });
      } catch (err) {
        toast(err.message || 'Falha ao encerrar ligação.', true);
      }
    });
  }

  function handleCallEvent(call) {
    if (!call) return;
    if (call.status === 'ended') {
      const hadCall = Boolean(state.activeCall);
      state.activeCall = null;
      stopCallRingtone();
      stopCallAudioBridge();
      renderCallWidget();
      if (hadCall) toast('Chamada encerrada.');
      return;
    }
    state.activeCall = call;
    renderCallWidget();
    if (call.status === 'ringing_in') {
      startCallRingtone();
    } else if (call.status === 'calling' || call.status === 'ringing_out' || call.status === 'active') {
      stopCallRingtone();
      startCallAudioBridge(call.sessionName);
    } else {
      stopCallRingtone();
    }
  }

  async function startVoiceCallForTicket(ticketId) {
    if (!ticketId) return;
    ensureCallPlayContext();
    try {
      toast('Iniciando ligação...');
      await api('/api/calls/start', 'POST', { ticketId });
    } catch (err) {
      toast(err.message || 'Não foi possível iniciar a ligação.', true);
    }
  }

  $('btnCallContact')?.addEventListener('click', () => startVoiceCallForTicket(state.activeTicketId));
  $('btnDesktopNotify')?.addEventListener('click', testWindowsBalloon);
  $('btnSound')?.addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    localStorage.setItem('wpp_sound', state.soundOn ? '1' : '0');
    renderSoundButton();
    if (state.soundOn) beep('soft');
  });
  renderSoundButton();

  // --- Fullscreen Media Lightbox (WhatsApp Web style) ---
  const lightboxState = {
    open: false,
    items: [],
    index: 0,
    zoom: 1,
    rotate: 0,
    tx: 0,
    ty: 0,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOriginX: 0,
    dragOriginY: 0,
  };

  function isImageMessageForLightbox(m) {
    if (!m || !m.media_url) return false;
    if (m.deleted && !can('can_view_audit')) return false;
    const mime = String(m.media_mime || '');
    return mime.startsWith('image/') || m.type === 'image' || m.type === 'sticker';
  }

  function msgToLightboxItem(m, fallbackSender = '') {
    const caption = m.body && !['[Imagem]', '[Figurinha]'].includes(m.body) ? displayBody(m.body) : '';
    const sender = m.from_me ? (m.sent_by_user_name || 'Você') : (m.sender_name || fallbackSender || 'Imagem');
    const timeLabel = m.timestamp ? fmtDateTimeShort(m.timestamp) : '';
    return {
      url: m.media_url,
      waId: m.wa_id || '',
      caption,
      sender,
      timeLabel,
      filename: m.media_filename || '',
    };
  }

  function applyLightboxTransform() {
    const img = $('lbImg');
    if (!img) return;
    if (lightboxState.zoom <= 1) {
      lightboxState.tx = 0;
      lightboxState.ty = 0;
    }
    img.style.transform = `translate(${lightboxState.tx}px, ${lightboxState.ty}px) scale(${lightboxState.zoom}) rotate(${lightboxState.rotate}deg)`;
    img.classList.toggle('is-zoomed', lightboxState.zoom > 1);
    img.classList.toggle('is-dragging', lightboxState.dragging);
    const zl = $('lbZoomLabel');
    if (zl) zl.textContent = `${Math.round(lightboxState.zoom * 100)}%`;
  }

  function resetLightboxTransform() {
    lightboxState.zoom = 1;
    lightboxState.rotate = 0;
    lightboxState.tx = 0;
    lightboxState.ty = 0;
    applyLightboxTransform();
  }

  function setLightboxZoom(nextZoom) {
    lightboxState.zoom = Math.min(4, Math.max(1, Number(nextZoom) || 1));
    applyLightboxTransform();
  }

  function renderMediaLightbox() {
    const overlay = $('mediaLightbox');
    if (!overlay || !lightboxState.open || !lightboxState.items.length) return;
    const item = lightboxState.items[lightboxState.index];
    if (!item) return;

    const img = $('lbImg');
    if (img) img.src = item.url;

    const sender = item.sender || 'Imagem';
    const initial = sender.replace(/^\+?\d[\d\s()-]*$/, '').trim().charAt(0).toUpperCase() || sender.charAt(0).toUpperCase() || '?';
    if ($('lbAvatar')) $('lbAvatar').textContent = initial;
    if ($('lbSender')) $('lbSender').textContent = sender;
    if ($('lbTime')) $('lbTime').textContent = item.timeLabel || '';
    if ($('lbCounter')) {
      $('lbCounter').textContent = lightboxState.items.length > 1 ? `${lightboxState.index + 1} de ${lightboxState.items.length}` : '';
    }

    const capEl = $('lbCaption');
    if (capEl) {
      capEl.textContent = item.caption || '';
      capEl.classList.toggle('hidden', !item.caption);
    }

    const hasMulti = lightboxState.items.length > 1;
    if ($('lbPrev')) {
      $('lbPrev').classList.toggle('hidden', !hasMulti);
      $('lbPrev').disabled = lightboxState.index <= 0;
    }
    if ($('lbNext')) {
      $('lbNext').classList.toggle('hidden', !hasMulti);
      $('lbNext').disabled = lightboxState.index >= lightboxState.items.length - 1;
    }

    const thumbsEl = $('lbThumbs');
    if (thumbsEl) {
      if (!hasMulti) {
        thumbsEl.classList.add('hidden');
        thumbsEl.innerHTML = '';
      } else {
        thumbsEl.classList.remove('hidden');
        thumbsEl.innerHTML = lightboxState.items
          .map(
            (it, idx) =>
              `<button type="button" class="lb-thumb ${idx === lightboxState.index ? 'active' : ''}" data-lb-idx="${idx}" aria-label="Imagem ${idx + 1}"><img src="${esc(it.url)}" alt="" loading="lazy" /></button>`
          )
          .join('');
        thumbsEl.querySelector('.lb-thumb.active')?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    }

    resetLightboxTransform();
  }

  function openMediaLightbox(items, startIndex = 0) {
    if (!items || !items.length) return;
    lightboxState.items = items;
    lightboxState.index = Math.min(items.length - 1, Math.max(0, Number(startIndex) || 0));
    lightboxState.open = true;
    $('mediaLightbox')?.classList.remove('hidden');
    renderMediaLightbox();
  }

  function closeMediaLightbox() {
    lightboxState.open = false;
    lightboxState.dragging = false;
    $('mediaLightbox')?.classList.add('hidden');
    const img = $('lbImg');
    if (img) img.removeAttribute('src');
  }

  function stepMediaLightbox(delta) {
    if (!lightboxState.open || lightboxState.items.length <= 1) return;
    const next = lightboxState.index + delta;
    if (next < 0 || next >= lightboxState.items.length) return;
    lightboxState.index = next;
    renderMediaLightbox();
  }

  $('lbClose')?.addEventListener('click', closeMediaLightbox);
  $('lbPrev')?.addEventListener('click', (e) => { e.stopPropagation(); stepMediaLightbox(-1); });
  $('lbNext')?.addEventListener('click', (e) => { e.stopPropagation(); stepMediaLightbox(1); });
  $('lbZoomIn')?.addEventListener('click', () => setLightboxZoom(lightboxState.zoom + 0.35));
  $('lbZoomOut')?.addEventListener('click', () => setLightboxZoom(lightboxState.zoom - 0.35));
  $('lbRotate')?.addEventListener('click', () => {
    lightboxState.rotate = (lightboxState.rotate + 90) % 360;
    applyLightboxTransform();
  });
  $('lbDownload')?.addEventListener('click', async () => {
    const item = lightboxState.items[lightboxState.index];
    if (!item?.url) return;
    try {
      const resp = await fetch(item.url, { credentials: 'same-origin' });
      if (!resp.ok) throw new Error('Falha ao baixar imagem.');
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = item.filename || item.url.split('/').pop() || 'imagem.jpg';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
    } catch {
      toast('Não foi possível baixar a imagem.', true);
    }
  });
  $('lbThumbs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.lb-thumb');
    if (!btn) return;
    const idx = Number(btn.dataset.lbIdx);
    if (Number.isInteger(idx) && idx >= 0 && idx < lightboxState.items.length) {
      lightboxState.index = idx;
      renderMediaLightbox();
    }
  });
  $('lbStage')?.addEventListener('click', (e) => {
    if (e.target === $('lbStage') || e.target === $('lbCanvasWrap')) closeMediaLightbox();
  });
  $('lbImg')?.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    setLightboxZoom(lightboxState.zoom > 1 ? 1 : 2);
  });
  $('lbStage')?.addEventListener('wheel', (e) => {
    if (!lightboxState.open) return;
    e.preventDefault();
    setLightboxZoom(lightboxState.zoom + (e.deltaY < 0 ? 0.25 : -0.25));
  }, { passive: false });
  $('lbImg')?.addEventListener('pointerdown', (e) => {
    if (lightboxState.zoom <= 1) return;
    e.preventDefault();
    lightboxState.dragging = true;
    lightboxState.dragStartX = e.clientX;
    lightboxState.dragStartY = e.clientY;
    lightboxState.dragOriginX = lightboxState.tx;
    lightboxState.dragOriginY = lightboxState.ty;
    e.target.setPointerCapture?.(e.pointerId);
    applyLightboxTransform();
  });
  $('lbImg')?.addEventListener('pointermove', (e) => {
    if (!lightboxState.dragging) return;
    lightboxState.tx = lightboxState.dragOriginX + (e.clientX - lightboxState.dragStartX);
    lightboxState.ty = lightboxState.dragOriginY + (e.clientY - lightboxState.dragStartY);
    applyLightboxTransform();
  });
  const stopLightboxDrag = () => {
    if (!lightboxState.dragging) return;
    lightboxState.dragging = false;
    applyLightboxTransform();
  };
  $('lbImg')?.addEventListener('pointerup', stopLightboxDrag);
  $('lbImg')?.addEventListener('pointercancel', stopLightboxDrag);

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.msg-img-btn');
    if (!btn) return;
    const url = btn.dataset.lbUrl || '';
    const waId = btn.dataset.lbWa || '';
    if (!url) return;

    // Respect multi-select mode in single chat and split panes
    const inSingle = btn.closest('#messagesList');
    if (inSingle) {
      if (state.selecting) return;
      e.preventDefault();
      e.stopPropagation();
      const contactFallback = state.activeTicket?.contact_name || state.activeTicket?.contact_phone || 'Imagem';
      const imgs = (state.messages || []).filter(isImageMessageForLightbox);
      const items = imgs.map((m) => msgToLightboxItem(m, contactFallback));
      const idx = Math.max(0, items.findIndex((it) => (waId && it.waId === waId) || it.url === url));
      openMediaLightbox(items.length ? items : [{ url, waId, caption: btn.dataset.lbCaption || '', sender: btn.dataset.lbSender || contactFallback, timeLabel: btn.dataset.lbTime || '', filename: btn.dataset.lbFilename || '' }], idx);
      return;
    }

    const splitBox = btn.closest('#splitMsgs0, #splitMsgs1');
    if (splitBox) {
      const paneIdx = splitBox.id === 'splitMsgs1' ? 1 : 0;
      const pane = state.splitPanes?.[paneIdx];
      if (pane?.selecting) return;
      e.preventDefault();
      e.stopPropagation();
      const contactFallback = pane?.activeTicket?.contact_name || pane?.activeTicket?.contact_phone || 'Imagem';
      const imgs = (pane?.messages || []).filter(isImageMessageForLightbox);
      const items = imgs.map((m) => msgToLightboxItem(m, contactFallback));
      const idx = Math.max(0, items.findIndex((it) => (waId && it.waId === waId) || it.url === url));
      openMediaLightbox(items.length ? items : [{ url, waId, caption: btn.dataset.lbCaption || '', sender: btn.dataset.lbSender || contactFallback, timeLabel: btn.dataset.lbTime || '', filename: btn.dataset.lbFilename || '' }], idx);
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    const container = btn.closest('#auditList, #pinDetailModal, #pinsModal, #balloonOverlay') || document;
    const allBtns = Array.from(container.querySelectorAll('.msg-img-btn'));
    const items = allBtns.map((b) => ({
      url: b.dataset.lbUrl || '',
      waId: b.dataset.lbWa || '',
      caption: b.dataset.lbCaption || '',
      sender: b.dataset.lbSender || 'Imagem',
      timeLabel: b.dataset.lbTime || '',
      filename: b.dataset.lbFilename || '',
    }));
    const idx = Math.max(0, allBtns.indexOf(btn));
    openMediaLightbox(items, idx);
  });

  // --- Update restart overlay & auto-reload ---
  let updatePollTimer = null;
  function showUpdateRestartOverlay(targetVersion) {
    const overlay = $('updateProgressOverlay');
    if (!overlay) return;
    if ($('updateOverlayTitle')) {
      $('updateOverlayTitle').textContent = targetVersion
        ? `Atualizando para v${targetVersion}...`
        : 'Atualizando CentralZap 24h...';
    }
    overlay.classList.remove('hidden');

    const prevVersion = state.updateState?.currentVersion || '';
    let sawOffline = false;
    if (updatePollTimer) clearInterval(updatePollTimer);
    updatePollTimer = setInterval(async () => {
      try {
        const res = await fetch(`/api/health?_=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) {
          sawOffline = true;
          return;
        }
        const data = await res.json();
        const isUpdated = targetVersion && data.version === targetVersion;
        const versionChanged = prevVersion && data.version && data.version !== prevVersion;
        if (isUpdated || versionChanged || (sawOffline && data.ok)) {
          clearInterval(updatePollTimer);
          updatePollTimer = null;
          window.location.replace(`/?updated=${encodeURIComponent(data.version || Date.now())}`);
        }
      } catch {
        sawOffline = true;
      }
    }, 2000);
  }

  // --- CHAT BALLOONS / MESSAGE QUEUES (e.g., "📦 Correios") ---
  function getBalloonById(id) {
    return (state.chatBalloons || []).find((b) => Number(b.id) === Number(id)) || null;
  }

  function renderBalloonBar() {
    const pillsEl = $('balloonBarPills');
    if (!pillsEl) return;
    const balloons = state.chatBalloons || [];
    const overlayOpen = !$('balloonOverlay')?.classList.contains('hidden');

    if (!balloons.length) {
      pillsEl.innerHTML = '<span class="balloon-empty-hint">Crie um balão (ex.: "📦 Correios") e direcione mensagens pelo menu ⌄ da mensagem</span>';
      return;
    }

    pillsEl.innerHTML = balloons
      .map((b) => {
        const cnt = Number(b.open_count || 0);
        const isActive = overlayOpen && Number(state.activeBalloonId) === Number(b.id);
        return `<button type="button" class="balloon-pill ${isActive ? 'active' : ''}" data-balloon-open="${b.id}" style="--bl-color:${esc(b.color)}" title="${esc(b.auto_route && b.keywords ? `Automático: ${b.keywords}` : 'Direcionamento manual de mensagens')}">${cnt > 0 ? '<span class="balloon-pill-unread"></span>' : ''}<span>${esc(b.icon)} ${esc(b.name)}</span><span class="balloon-pill-cnt">${cnt}</span></button>`;
      })
      .join('');

    pillsEl.querySelectorAll('[data-balloon-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.balloonOpen);
        const isAlready = !$('balloonOverlay')?.classList.contains('hidden') && Number(state.activeBalloonId) === id;
        if (isAlready) closeBalloonOverlay();
        else openBalloonOverlay(id);
      });
    });
  }

  function closeBalloonOverlay() {
    $('balloonOverlay')?.classList.add('hidden');
    state.activeBalloonId = null;
    renderBalloonBar();
  }

  async function openBalloonOverlay(balloonId) {
    const b = getBalloonById(balloonId);
    if (!b) return;
    $('pinOverlay')?.classList.add('hidden');
    state.activeBalloonId = b.id;
    state.balloonOverlayTab = 'open';
    state.balloonOverlaySearch = '';
    $('balloonOverlay')?.classList.remove('hidden');
    renderBalloonBar();
    await loadBalloonOverlayItems(b.id, 'open');
  }

  async function loadBalloonOverlayItems(balloonId, status = 'open') {
    try {
      const res = await api(`/api/balloons/${balloonId}/items?status=${encodeURIComponent(status)}`);
      if (Number(state.activeBalloonId) !== Number(balloonId)) return;
      state.balloonOverlayItems = res.items || [];
      renderBalloonOverlay();
    } catch (err) {
      toast(err.message, true);
    }
  }

  function renderBalloonOverlay() {
    const content = $('balloonOverlayContent');
    if (!content) return;
    const b = getBalloonById(state.activeBalloonId);
    if (!b) return closeBalloonOverlay();

    const tab = state.balloonOverlayTab || 'open';
    const q = (state.balloonOverlaySearch || '').trim().toLowerCase();
    const canResolve = can('can_resolve_pins') || state.user?.role === 'admin';
    const items = (state.balloonOverlayItems || []).filter((it) => {
      if (!q) return true;
      const hay = `${it.contact_name || ''} ${it.sender_name || ''} ${it.body || ''} ${it.session_label || ''} ${it.created_by_name || ''}`.toLowerCase();
      return hay.includes(q);
    });

    content.innerHTML = `
      <div class="pin-drawer-card balloon-overlay-card" style="--bl-color:${esc(b.color)}">
        <div class="card-head" style="margin-bottom:8px">
          <div class="row-gap" style="min-width:0">
            <span style="font-size:19px">${esc(b.icon)}</span>
            <div style="min-width:0">
              <h2 style="margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(b.name)}</h2>
              <div class="mono" style="font-size:10.5px">${b.auto_route && b.keywords ? `⚡ Auto: ${esc(b.keywords)}` : 'Direcionamento manual de mensagens'}</div>
            </div>
          </div>
          <div class="row-gap" style="gap:5px;flex-shrink:0">
            <button type="button" class="btn secondary sm" data-bl-ov-edit="${b.id}">⚙ Editar</button>
            <button type="button" class="btn ghost sm" data-bl-ov-close="1" title="Fechar (Esc)">✕</button>
          </div>
        </div>

        <div class="pin-drawer-tabs" style="margin-bottom:8px">
          <button type="button" class="pin-tab-btn ${tab === 'open' ? 'active' : ''}" data-bl-tab="open">Pendentes (${Number(b.open_count || 0)})</button>
          <button type="button" class="pin-tab-btn ${tab === 'resolved' ? 'active' : ''}" data-bl-tab="resolved">Concluídas (${Number(b.resolved_count || 0)})</button>
        </div>

        <input id="balloonOverlaySearch" type="text" placeholder="Filtrar mensagens por texto, contato ou remetente..." value="${esc(state.balloonOverlaySearch || '')}" style="margin:0" />

        <div class="balloon-item-list">
          ${
            items.length
              ? items
                  .map((it) => {
                    const mediaHtml = it.media_url
                      ? buildMediaHtml({
                          wa_id: it.wa_id,
                          type: it.message_type,
                          body: it.body,
                          media_url: it.media_url,
                          media_mime: it.media_mime,
                          media_filename: it.media_filename,
                          from_me: it.from_me,
                          sender_name: it.sender_name || it.contact_name,
                          timestamp: it.msg_timestamp || it.created_at,
                        })
                      : '';
                    const hideGeneric = it.media_url && ['[Imagem]', '[Áudio]', '[Vídeo]', '[Figurinha]'].includes(it.body);
                    const canDel = state.user?.role === 'admin' || canResolve || Number(it.created_by_user_id) === Number(state.user?.id);
                    return `
                      <div class="balloon-item-card ${it.status === 'resolved' ? 'is-resolved' : ''}" style="--bl-color:${esc(b.color)}" data-bl-item="${it.id}">
                        <div class="balloon-item-head">
                          <div class="balloon-item-who">
                            <span>${esc(it.contact_name || it.contact_phone || 'Conversa')}</span>
                            ${it.session_label ? `<span class="account-pill"><i style="background:${getAccountColor(it.session_name)}"></i>${esc(it.session_label)}</span>` : ''}
                            ${it.added_by === 'auto' ? '<span class="balloon-auto-badge">⚡ Auto</span>' : ''}
                          </div>
                          <span class="mono" style="font-size:10.5px">${esc(fmtDateTimeShort(it.msg_timestamp || it.created_at))}</span>
                        </div>
                        ${it.sender_name && !it.from_me && it.sender_name !== it.contact_name ? `<div class="mono" style="font-size:10.5px;color:#38bdf8">De: ${esc(it.sender_name)}</div>` : ''}
                        <div class="balloon-item-body">
                          ${hideGeneric ? '' : `<div>${esc(displayBody(it.body) || (it.media_url ? '' : '(sem texto)'))}</div>`}
                          ${mediaHtml}
                        </div>
                        ${it.note ? `<div class="pin-drawer-card-note">📝 ${esc(it.note)}</div>` : ''}
                        <div class="balloon-item-foot">
                          <span class="mono" style="font-size:10.5px">${
                            it.status === 'resolved'
                              ? `✓ Concluída por ${esc(it.resolved_by_name || 'Operador')}`
                              : it.added_by === 'auto'
                                ? 'Direcionada automaticamente'
                                : `Enviada por ${esc(it.created_by_name || 'Operador')}`
                          }</span>
                          <div class="row-gap" style="gap:5px">
                            ${it.ticket_id ? `<button type="button" class="btn secondary sm" data-bl-jump-tk="${it.ticket_id}" data-bl-jump-wa="${esc(it.wa_id)}">Abrir mensagem</button>` : ''}
                            ${
                              canResolve && it.status === 'open'
                                ? `<button type="button" class="btn primary sm" data-bl-resolve="${it.id}">✓ Concluir</button>`
                                : canResolve && it.status === 'resolved'
                                  ? `<button type="button" class="btn secondary sm" data-bl-reopen="${it.id}">↺ Reabrir</button>`
                                  : ''
                            }
                            ${canDel ? `<button type="button" class="btn ghost sm" data-bl-item-del="${it.id}" title="Remover do balão">✕</button>` : ''}
                          </div>
                        </div>
                      </div>`;
                  })
                  .join('')
              : `<div class="empty-hint">${tab === 'open' ? 'Nenhuma mensagem pendente neste balão.<br/>Use <strong>⌄ → Enviar para Balão…</strong> em qualquer mensagem da conversa!' : 'Nenhuma mensagem concluída neste balão.'}</div>`
          }
        </div>
      </div>
    `;

    content.querySelector('[data-bl-ov-close]')?.addEventListener('click', closeBalloonOverlay);
    content.querySelector('[data-bl-ov-edit]')?.addEventListener('click', () => openBalloonModal(b.id));
    content.querySelectorAll('[data-bl-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.balloonOverlayTab = btn.dataset.blTab;
        loadBalloonOverlayItems(b.id, state.balloonOverlayTab);
      });
    });
    const searchEl = content.querySelector('#balloonOverlaySearch');
    if (searchEl) {
      searchEl.addEventListener('input', () => {
        state.balloonOverlaySearch = searchEl.value;
        const pos = searchEl.selectionStart;
        renderBalloonOverlay();
        const nextEl = $('balloonOverlayContent')?.querySelector('#balloonOverlaySearch');
        if (nextEl) {
          nextEl.focus();
          try { nextEl.setSelectionRange(pos, pos); } catch {}
        }
      });
    }
    content.querySelectorAll('[data-bl-jump-tk]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = Number(btn.dataset.blJumpTk);
        const wid = btn.dataset.blJumpWa || null;
        closeBalloonOverlay();
        jumpToPinTicket(null, tid, wid);
      });
    });
    content.querySelectorAll('[data-bl-resolve]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api(`/api/balloon-items/${btn.dataset.blResolve}/resolve`, 'POST', {});
          if (res?.balloons) state.chatBalloons = res.balloons;
          renderBalloonBar();
          await loadBalloonOverlayItems(b.id, state.balloonOverlayTab);
          toast('Mensagem concluída no balão!');
        } catch (err) { toast(err.message, true); }
      });
    });
    content.querySelectorAll('[data-bl-reopen]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api(`/api/balloon-items/${btn.dataset.blReopen}/reopen`, 'POST', {});
          if (res?.balloons) state.chatBalloons = res.balloons;
          renderBalloonBar();
          await loadBalloonOverlayItems(b.id, state.balloonOverlayTab);
          toast('Mensagem reaberta.');
        } catch (err) { toast(err.message, true); }
      });
    });
    content.querySelectorAll('[data-bl-item-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api(`/api/balloon-items/${btn.dataset.blItemDel}`, 'DELETE');
          if (res?.balloons) state.chatBalloons = res.balloons;
          renderBalloonBar();
          await loadBalloonOverlayItems(b.id, state.balloonOverlayTab);
          toast('Mensagem removida do balão.');
        } catch (err) { toast(err.message, true); }
      });
    });
  }

  function closeBalloonPicker() {
    $('balloonPickerMenu')?.classList.add('hidden');
  }

  function openBalloonPickerForMessages({ ticketId, msgs = [], anchorEl = null, coords = null, onDone = null }) {
    const menu = $('balloonPickerMenu');
    if (!menu) return;
    const waIds = Array.from(new Set((msgs || []).map((m) => String(m?.wa_id || '').trim()).filter(Boolean)));
    if (!ticketId || !waIds.length) return;
    const balloons = state.chatBalloons || [];
    const headerLabel = waIds.length > 1 ? `Enviar ${waIds.length} mensagens para:` : 'Enviar mensagem para:';

    menu.innerHTML = `
      <div class="bl-pick-head">${headerLabel}</div>
      ${
        balloons.length
          ? balloons
              .map(
                (b) => `<button type="button" class="bl-pick-item" data-pick-bl="${b.id}" style="--bl-color:${esc(b.color)}"><span>${esc(b.icon)} ${esc(b.name)}</span><span class="bl-pick-cnt">${Number(b.open_count || 0)}</span></button>`
              )
              .join('')
          : '<div class="muted" style="font-size:11.8px;padding:6px 8px">Nenhum balão criado ainda.</div>'
      }
      <div class="bl-pick-sep"></div>
      <button type="button" class="bl-pick-new" data-pick-bl-new="1">+ Criar novo balão…</button>
    `;

    menu.classList.remove('hidden');
    let left = 20;
    let top = 20;
    if (coords && typeof coords.x === 'number') {
      left = coords.x;
      top = coords.y;
    } else if (anchorEl?.getBoundingClientRect) {
      const r = anchorEl.getBoundingClientRect();
      left = r.left;
      top = r.bottom + 6;
    }
    const mw = menu.offsetWidth || 240;
    const mh = menu.offsetHeight || 160;
    left = Math.min(Math.max(10, left), window.innerWidth - mw - 10);
    top = Math.min(Math.max(10, top), window.innerHeight - mh - 10);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    menu.querySelectorAll('[data-pick-bl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const bId = Number(btn.dataset.pickBl);
        const bl = getBalloonById(bId);
        try {
          const res = await api(`/api/balloons/${bId}/messages`, 'POST', { ticketId: Number(ticketId), waIds });
          if (res?.balloons) state.chatBalloons = res.balloons;
          renderBalloonBar();
          if (Number(state.activeBalloonId) === bId && !$('balloonOverlay')?.classList.contains('hidden')) {
            loadBalloonOverlayItems(bId, state.balloonOverlayTab);
          }
          toast(
            waIds.length > 1
              ? `${bl?.icon || '📦'} ${waIds.length} mensagens enviadas para "${bl?.name || 'balão'}"!`
              : `${bl?.icon || '📦'} Mensagem enviada para "${bl?.name || 'balão'}"!`
          );
          closeBalloonPicker();
          if (typeof onDone === 'function') onDone();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
    menu.querySelector('[data-pick-bl-new]')?.addEventListener('click', () => {
      closeBalloonPicker();
      openBalloonModal(null, { ticketId: Number(ticketId), waIds, onDone });
    });
  }

  function renderBalloonModalList() {
    const listEl = $('blExistingList');
    if (!listEl) return;
    const balloons = state.chatBalloons || [];
    const canDel = state.user?.role === 'admin' || can('can_manage_replies');
    listEl.innerHTML = balloons.length
      ? balloons
          .map(
            (b) => `
        <div class="bl-existing-row">
          <div class="bl-existing-meta">
            <div class="bl-existing-title">
              <span class="bl-existing-dot" style="background:${esc(b.color)}"></span>
              <span>${esc(b.icon)} ${esc(b.name)}</span>
              ${b.auto_route && b.keywords ? '<span class="pill ok" style="font-size:10px;padding:1px 6px">Auto</span>' : '<span class="pill" style="font-size:10px;padding:1px 6px">Manual</span>'}
              <span class="mono" style="font-size:10.5px">(${Number(b.open_count || 0)} pend.)</span>
            </div>
            <div class="bl-existing-kw">${esc(b.keywords ? `Palavras-chave: ${b.keywords}` : 'Somente direcionamento manual')}</div>
          </div>
          <div class="row-gap" style="gap:5px">
            <button type="button" class="btn secondary sm" data-bl-edit="${b.id}">Editar</button>
            ${canDel ? `<button type="button" class="btn danger sm" data-bl-del="${b.id}">Excluir</button>` : ''}
          </div>
        </div>`
          )
          .join('')
      : '<div class="muted" style="font-size:12px">Nenhum balão criado ainda. Crie acima o primeiro (ex.: Correios)!</div>';

    listEl.querySelectorAll('[data-bl-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openBalloonModal(Number(btn.dataset.blEdit)));
    });
    listEl.querySelectorAll('[data-bl-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.blDel);
        const b = getBalloonById(id);
        if (!confirm(`Remover o balão "${b?.name || ''}"? As conversas originais não serão apagadas.`)) return;
        try {
          const res = await api(`/api/balloons/${id}`, 'DELETE');
          state.chatBalloons = res.balloons || [];
          if (Number(state.activeBalloonId) === id) closeBalloonOverlay();
          renderBalloonModalList();
          renderBalloonBar();
          toast('Balão removido.');
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  function syncBalloonPresetUI(icon, color) {
    $('blIconPresets')?.querySelectorAll('[data-bl-icon]').forEach((b) => {
      b.classList.toggle('active', b.dataset.blIcon === icon);
    });
    $('blColorPresets')?.querySelectorAll('[data-bl-color]').forEach((b) => {
      b.classList.toggle('active', b.dataset.blColor.toLowerCase() === String(color || '').toLowerCase());
    });
  }

  function openBalloonModal(editId = null, pendingPayload = null) {
    const existing = editId ? getBalloonById(editId) : null;
    state.editingBalloonId = existing ? existing.id : null;
    state.balloonPendingPayload = pendingPayload || null;
    $('balloonModalTitle').textContent = existing ? `Editar Balão: ${existing.icon} ${existing.name}` : 'Novo Balão de Mensagens';
    $('blNameInput').value = existing?.name || '';
    $('blIconInput').value = existing?.icon || '📦';
    $('blAutoRoute').checked = existing ? Boolean(existing.auto_route) : true;
    $('blKeywordsInput').value = existing?.keywords || '';
    $('blKeywordsWrap')?.classList.toggle('hidden', !$('blAutoRoute').checked);
    syncBalloonPresetUI($('blIconInput').value, existing?.color || '#f59e0b');
    renderBalloonModalList();
    $('balloonModal')?.classList.remove('hidden');
    setTimeout(() => $('blNameInput')?.focus(), 40);
  }

  function closeBalloonModal() {
    state.editingBalloonId = null;
    state.balloonPendingPayload = null;
    $('balloonModal')?.classList.add('hidden');
  }

  $('btnNewBalloon')?.addEventListener('click', () => openBalloonModal(null));
  $('btnCloseBalloonModal')?.addEventListener('click', closeBalloonModal);
  $('btnCancelBalloonEdit')?.addEventListener('click', closeBalloonModal);
  $('balloonModal')?.addEventListener('click', (e) => {
    if (e.target === $('balloonModal')) closeBalloonModal();
  });
  $('blAutoRoute')?.addEventListener('change', () => {
    $('blKeywordsWrap')?.classList.toggle('hidden', !$('blAutoRoute').checked);
  });
  $('blIconPresets')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bl-icon]');
    if (!btn) return;
    $('blIconInput').value = btn.dataset.blIcon;
    syncBalloonPresetUI(btn.dataset.blIcon, document.querySelector('.bl-color-dot.active')?.dataset.blColor || '#f59e0b');
  });
  $('blColorPresets')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bl-color]');
    if (!btn) return;
    syncBalloonPresetUI($('blIconInput').value, btn.dataset.blColor);
  });
  $('btnSaveBalloon')?.addEventListener('click', async () => {
    const name = ($('blNameInput')?.value || '').trim();
    const icon = ($('blIconInput')?.value || '📦').trim() || '📦';
    const color = document.querySelector('.bl-color-dot.active')?.dataset.blColor || '#f59e0b';
    const auto_route = Boolean($('blAutoRoute')?.checked);
    const keywords = ($('blKeywordsInput')?.value || '').trim();
    if (!name) return toast('Informe o nome do balão (ex.: Correios).', true);
    try {
      const pending = state.balloonPendingPayload;
      let res;
      if (state.editingBalloonId) {
        res = await api(`/api/balloons/${state.editingBalloonId}`, 'PATCH', { name, icon, color, auto_route, keywords });
        toast(`Balão "${res.balloon.icon} ${res.balloon.name}" atualizado!`);
      } else {
        res = await api('/api/balloons', 'POST', { name, icon, color, auto_route, keywords });
        toast(`Balão "${res.balloon.icon} ${res.balloon.name}" criado!`);
      }
      state.chatBalloons = res.balloons || state.chatBalloons;
      if (pending?.ticketId && pending?.waIds?.length && res.balloon?.id && !state.editingBalloonId) {
        const assignRes = await api(`/api/balloons/${res.balloon.id}/messages`, 'POST', {
          ticketId: pending.ticketId,
          waIds: pending.waIds,
        });
        if (assignRes?.balloons) state.chatBalloons = assignRes.balloons;
        if (typeof pending.onDone === 'function') pending.onDone();
      }
      renderBalloonBar();
      if (state.activeBalloonId && !$('balloonOverlay')?.classList.contains('hidden')) {
        renderBalloonOverlay();
      }
      closeBalloonModal();
    } catch (err) {
      toast(err.message, true);
    }
  });
  document.addEventListener('click', (e) => {
    const menu = $('balloonPickerMenu');
    if (menu && !menu.classList.contains('hidden') && !menu.contains(e.target) && !e.target.closest('#ctxBalloonBtn') && !e.target.closest('#btnSelectBalloon') && !e.target.closest('[id^="splitSelectBalloon"]')) {
      closeBalloonPicker();
    }
  });

  document.addEventListener('visibilitychange', syncUiFocusState);
  window.addEventListener('focus', syncUiFocusState);
  window.addEventListener('blur', syncUiFocusState);
  window.addEventListener('beforeunload', () => {
    navigator.sendBeacon?.('/api/ui-state', new Blob([JSON.stringify({ focused: false })], { type: 'application/json' }));
  });
  setTimeout(syncUiFocusState, 500);

  bootstrap();
})();
