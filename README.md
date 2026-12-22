# CentralZap 24h

Central desktop **Multi-WhatsApp para Portaria Remota 24h** (Windows 10 / 11), com atendimento simultâneo de várias contas WhatsApp, modo **2 contas lado a lado**, **chamadas de voz full-duplex**, **Copiloto de IA**, **balões de passagem de plantão** (com múltiplas conversas/mensagens), **controle de privilégios e isolamento opcional por condomínio**, **auditoria imutável**, **backups automáticos do SQLite**, **instalador oficial NSIS** e **atualização automática via GitHub Releases**.

---

## Principais Recursos

- **Multi-WhatsApp Unificado + Modo Lado a Lado:** gerencie múltiplos números no mesmo painel, com visualização de 2 contas simultaneamente.
- **Ligações de Voz no CentralZap 24h:** faça e atenda chamadas de voz do WhatsApp diretamente pelo painel (via WebSocket `/ws/call`).
- **Copiloto de IA (Opcional):** transcrição de áudio, leitura de fotos, sugestão de resposta, resumo de plantão e radar inteligente de conversas aguardando resposta.
- **Passagem de Plantão (Balões no Topo):** fixe mensagens específicas (texto, áudio, foto, documento) ou várias conversas agrupadas em balões de prioridade (`Urgente`, `Atenção`, `Normal`) com checklist por item, sincronização em tempo real e histórico de concluídas.
- **Encaminhamento Multi-Seleção & Sincronização Completa:** selecione várias mensagens na ordem exata e encaminhe para vários contatos/conversas ou direto para um Balão de Plantão.
- **Controle de Acesso (RBAC) & Auditoria Completa:** distinção entre **Supervisor** e **Operador**, editor de privilégios granulares em tempo real, preservação de mensagens/mídias apagadas exclusivamente para supervisores e exportação CSV (Excel).
- **Notificações Nativas Windows & Presença em Tempo Real:** balões nativos mesmo minimizado (`WppToast.exe`) e indicador de `digitando…` / `gravando áudio…` / `online`.
- **Instalador NSIS + Auto-Update via GitHub Releases:** atualização com 1 clique diretamente pelo painel ou ícone da bandeja, com verificação **SHA-256** e preservação total da pasta `data\`.

---

## Segurança, Isolamento & Backups (v1.4.2)

O CentralZap 24h inclui um pacote completo de endurecimento de segurança cobrindo os principais controles defensivos:

- **Autenticação & Sessões:**
  - Senhas armazenadas com **`scrypt`** (salt aleatório de 16 bytes, chave de 64 bytes) e comparação em tempo constante (`crypto.timingSafeEqual`), com upgrade automático de hashes legados PBKDF2.
  - Cookies de sessão com `HttpOnly; SameSite=Strict` (e flag **`Secure`** ativada automaticamente sob HTTPS / proxy TLS).
  - Sessão deslizante padrão de **24h** (`WPP_TOKEN_TTL_HOURS`) com identificador único (`jti`) por token.
  - **Revogação real no servidor (`token_version`):** `logout`, troca ou redefinição de senha, suspensão de conta ou mudança de perfil/condomínio invalidam tokens antigos imediatamente e encerram conexões SSE ativas daquele usuário.
- **Criptografia de Segredos em Repouso:**
  - Módulo [`src/secretBox.js`](src/secretBox.js) (`AES-256-GCM`) cifra automaticamente `geminiApiKey`, `groqApiKey` (`copilot-config.json`) e `githubToken` (`update-config.json`) com migração transparente de arquivos antigos em texto puro.
  - Nenhum segredo hardcoded no código-fonte; o fallback inseguro de assinatura de tokens foi removido.
- **Isolamento Opcional por Condomínio (RLS "meio-termo"):**
  - **Supervisores (`admin`)** e **operadores sem condomínio vinculado** continuam enxergando toda a central normalmente.
  - **Operadores vinculados a um condomínio específico** (selecionável no cadastro e edição de usuários) ficam restritos no backend em `tickets`, `contacts`, `sessions`, `pins`, `radar`, `media`, `calls`, `/ws/call`, `copilot/*`, encaminhamentos (`forward`) e eventos SSE — tentativas fora do escopo retornam `403` e são registradas na auditoria.
- **Proteção de Rede, CSRF & Security Headers:**
  - `Content-Security-Policy` estrita (`script-src 'self'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-origin` e `Cross-Origin-Opener-Policy: same-origin`.
  - Suporte opcional a **`FORCE_HTTPS=1`** (redirecionamento HTTP→HTTPS para `GET`/`HEAD` e `426` nos demais métodos) e header **`Strict-Transport-Security` (HSTS)** quando servido via HTTPS ou proxy confiável (`TRUST_PROXY=1`).
  - Validação de `Origin` e `Sec-Fetch-Site` em requisições mutáveis (`POST`/`PATCH`/`DELETE`) e no upgrade do WebSocket **`/ws/call`** (proteção anti-CSRF e anti-CSWSH), com allowlist opcional via `CORS_ALLOWED_ORIGINS`. Hooks internos em loopback com `X-Internal-Token` continuam funcionando normalmente.
- **Validação de Inputs, SQLi, XSS & Uploads Seguros:**
  - Consultas ao SQLite (`node:sqlite`) usam **prepared statements parametrizados (`?`)** com listas fechadas de colunas em atualizações dinâmicas.
  - Proteção XSS com CSP rígida e escape consistente via `esc()` no frontend.
  - Módulo [`src/validators.js`](src/validators.js) sanitiza payloads de `PATCH /api/tickets/:id`, regras automáticas, condomínios, etiquetas, respostas rápidas e notas, e reduz o limite padrão de `readJsonBody` para **256 KB** (limites maiores apenas nas rotas de mídia).
  - Uploads (`send-file` / `send-audio`) possuem **allowlist de extensões**, bloqueio rígido de executáveis/scripts (`.exe`, `.bat`, `.ps1`, `.html`, `.svg`, etc.), limites por categoria (12 MB imagem/áudio, 20 MB documentos, 25 MB vídeo) e verificação de **magic bytes** (bloqueia executáveis disfarçados de imagem/PDF). Arquivos genéricos em `/media/` são servidos com `Content-Disposition: attachment`.
- **Rate Limit, Monitoramento & Auditoria de Segurança:**
  - Limite global de `300 req/min` por usuário autenticado na API + limites específicos em login, setup, troca de senha, envio de mensagens/mídia, sincronização, ligações, balões, verificação de atualização, Copiloto e backup manual.
  - Proteção anti **brute-force por conta** no login (`429` após 10 falhas em 15 minutos).
  - Novos eventos gravados em `audit_logs` (com alertas em tempo real para supervisores nos casos críticos): `auth_login_failed`, `auth_bruteforce_blocked`, `security_access_denied`, `security_origin_blocked`, `security_upload_blocked` e `backup_manual`.
  - Mensagens de erro passam por `safeErrorMessage()` para nunca vazar caminhos de disco ou stack traces ao cliente.
  - Rotação automática de `data\server.log` ao ultrapassar **5 MB** (no backend e na inicialização do `Launcher.cs`).
- **Backups Automáticos & Dependências Pinadas:**
  - Módulo [`src/backup.js`](src/backup.js) executa backup consistente diário do SQLite via **`VACUUM INTO`** em `data\backups\` com retenção padrão de **14 dias** (mantendo sempre ao menos os 3 mais recentes), além das rotas exclusivas para supervisores `GET /api/backups` e `POST /api/backups/run`.
  - Dependência `@wppconnect-team/wppconnect` fixada em versão semver (`^2.4.8`) em `package.json`.

### Variáveis de Ambiente Opcionais (Segurança & Backup)

| Variável | Padrão | Descrição |
|---|---|---|
| `FORCE_HTTPS` | *(desligado)* | Quando `1`, exige HTTPS fora de loopback (redireciona `GET`/`HEAD` e retorna `426` nos demais). |
| `TRUST_PROXY` | *(desligado)* | Quando `1`, confia em `X-Forwarded-For` e `X-Forwarded-Proto` vindos de proxy reverso. |
| `COOKIE_SECURE` | *(automático em HTTPS)* | Quando `1`, força o atributo `Secure` no cookie de sessão. |
| `CORS_ALLOWED_ORIGINS` | *(vazio)* | Lista separada por vírgulas de origens extras autorizadas para CORS/CSRF. |
| `WPP_TOKEN_TTL_HOURS` | `24` | Tempo de expiração deslizante do token de sessão em horas (`0` desativa expiração por relógio). |
| `WPP_MASTER_KEY` | *(gerada em `data\.master.key`)* | Chave mestra opcional (`>= 16` chars) usada pelo `secretBox.js` (`AES-256-GCM`). |
| `WPP_BACKUP_ENABLED` | `1` | Defina `0` para desativar o backup automático diário do SQLite. |
| `WPP_BACKUP_INTERVAL_HOURS` | `24` | Intervalo em horas entre backups automáticos. |
| `WPP_BACKUP_RETENTION_DAYS` | `14` | Dias de retenção dos backups em `data\backups\` (mínimo 3 arquivos preservados). |

---

## Como Executar em Desenvolvimento

Requisitos: **Node.js 22+** (com `node:sqlite`) e **Google Chrome** ou **Microsoft Edge** instalado.

```powershell
npm install
npm start
```

O painel sobe em `http://127.0.0.1:3456`. No primeiro acesso (banco vazio), o sistema abre a tela guiada para criar a conta **Supervisor**.

---

## Como Gerar uma Nova Versão (Instalador NSIS + GitHub Release)

Requisito adicional de build: **Nullsoft NSIS 3.x** (`makensis.exe`) e `.NET Framework csc.exe` (nativo do Windows).

```powershell
.\build\build-release.ps1 -Version 1.4.2 -Notes "Descrição das melhorias desta versão"
```

O script atualiza a versão automaticamente, compila `CentralZap24h.exe` e `WppToast.exe`, audita vazamentos (`LEAKS: 0`, incluindo `.auth.secret`, `.master.key`, `*.sqlite` e configs sensíveis) e gera em `dist\`:

1. `CentralZap24h-Setup-1.4.2.exe` — Instalador oficial NSIS para Windows (atualiza mantendo `data\` intacta)
2. `latest.json` — Manifesto com versão, tamanho, changelog e hash **SHA-256**
3. `CentralZap24h-Windows.zip` — Pacote portátil de backup

Para disponibilizar a atualização para todos os postos, crie uma nova **Release** neste repositório com a tag `v1.4.2` e anexe **`CentralZap24h-Setup-1.4.2.exe`** e **`latest.json`**.
