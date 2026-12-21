# CentralZap 24h — Fox Protege

Central desktop **Multi-WhatsApp para Portaria Remota 24h** (Windows 10 / 11), com atendimento simultâneo de várias contas WhatsApp, modo **2 contas lado a lado**, **balões de passagem de plantão** (com múltiplas conversas/mensagens), **controle de privilégios por operador**, **auditoria imutável de mensagens apagadas**, **instalador oficial NSIS** e **atualização automática via GitHub Releases**.

---

## Principais Recursos

- **Multi-WhatsApp Unificado + Modo Lado a Lado:** gerencie múltiplos números no mesmo painel, com visualização de 2 contas simultaneamente.
- **Passagem de Plantão (Balões no Topo):** fixe mensagens específicas (texto, áudio, foto, documento) ou várias conversas agrupadas em balões de prioridade (`Urgente`, `Atenção`, `Normal`) com checklist por item, sincronização em tempo real e histórico de concluídas.
- **Encaminhamento Multi-Seleção & Sincronização Completa:** selecione várias mensagens na ordem exata e encaminhe para vários contatos/conversas ou direto para um Balão de Plantão.
- **Controle de Acesso (RBAC) & Auditoria Completa:** distinção entre **Supervisor** e **Operador**, editor de privilégios granulares em tempo real, preservação de mensagens/mídias apagadas exclusivamente para supervisores e exportação CSV (Excel).
- **Sessão Contínua 24h & Segurança Local:** autenticação por usuário/senha (`scrypt` + cookie `HttpOnly; SameSite=Strict`), sem queda automática de sessão durante plantões 24h, CSP estrita e proteção SSRF.
- **Notificações Nativas Windows & Presença em Tempo Real:** balões nativos mesmo minimizado (`WppToast.exe`) e indicador de `digitando…` / `gravando áudio…` / `online`.
- **Instalador NSIS + Auto-Update via GitHub Releases:** atualização com 1 clique diretamente pelo painel ou ícone da bandeja, com verificação **SHA-256** e preservação total da pasta `data\`.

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
.\build\build-release.ps1 -Version 1.2.0 -Notes "Descrição das melhorias desta versão"
```

O script atualiza a versão automaticamente, compila `CentralZap24h.exe` e `WppToast.exe`, audita vazamentos (`LEAKS: 0`) e gera em `dist\`:

1. `CentralZap24h-Setup-1.2.0.exe` — Instalador oficial NSIS para Windows (atualiza mantendo `data\` intacta)
2. `latest.json` — Manifesto com versão, tamanho, changelog e hash **SHA-256**
3. `CentralZap24h-Windows.zip` — Pacote portátil de backup

Para disponibilizar a atualização para todos os postos, crie uma nova **Release** neste repositório com a tag `v1.2.0` e anexe **`CentralZap24h-Setup-1.2.0.exe`** e **`latest.json`**.
