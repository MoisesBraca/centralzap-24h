const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { encryptSecret, decryptSecret, isEncryptedSecret } = require('./secretBox');

const PKG_PATH = path.join(__dirname, '..', 'package.json');
let PKG = { version: '1.2.0', centralzap: {} };
try {
  PKG = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8').replace(/^\uFEFF/, ''));
} catch {}

const CURRENT_VERSION = String(PKG.version || '1.1.0').trim();
const DEFAULT_GITHUB_REPO = String(process.env.WPP_GITHUB_REPO || PKG.centralzap?.githubRepo || '').trim();
const GITHUB_REPO_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;

const ALLOWED_UPDATE_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'raw.githubusercontent.com',
]);

function normalizeVersion(v) {
  return String(v || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('+')[0];
}

function compareSemver(a, b) {
  const pa = normalizeVersion(a).split('.').map((x) => parseInt(x, 10) || 0);
  const pb = normalizeVersion(b).split('.').map((x) => parseInt(x, 10) || 0);
  const len = Math.max(3, pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function isValidGithubRepo(repo) {
  return GITHUB_REPO_RE.test(String(repo || '').trim());
}

function isAllowedUpdateUrl(rawUrl) {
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
  const host = u.hostname.toLowerCase();
  if (ALLOWED_UPDATE_HOSTS.has(host)) return true;
  if (host.endsWith('.githubusercontent.com')) return true;
  return false;
}

function requestWithRedirects(rawUrl, headers = {}, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const go = (targetUrl, currentHeaders, hops) => {
      if (!isAllowedUpdateUrl(targetUrl)) {
        return reject(new Error('URL de atualização não permitida por política de segurança.'));
      }
      const u = new URL(targetUrl);
      const client = u.protocol === 'http:' ? http : https;
      const req = client.get(
        u,
        {
          headers: {
            'User-Agent': `CentralZap24h/${CURRENT_VERSION}`,
            ...currentHeaders,
          },
          timeout: 30000,
        },
        (res) => {
          const status = res.statusCode || 0;
          if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
            res.resume();
            if (hops >= maxRedirects) return reject(new Error('Muitos redirecionamentos ao baixar atualização.'));
            const nextUrl = new URL(res.headers.location, targetUrl).toString();
            const nextHeaders = { ...currentHeaders };
            // Strip Authorization header when redirecting to CDN/S3 signed URLs
            if (new URL(nextUrl).hostname.toLowerCase() !== u.hostname.toLowerCase()) {
              delete nextHeaders.Authorization;
            }
            return go(nextUrl, nextHeaders, hops + 1);
          }
          resolve(res);
        }
      );
      req.on('timeout', () => {
        req.destroy(new Error('Tempo esgotado ao conectar ao servidor de atualizações.'));
      });
      req.on('error', reject);
    };
    go(rawUrl, headers, 0);
  });
}

async function fetchJson(rawUrl, headers = {}, maxBytes = 2 * 1024 * 1024) {
  const res = await requestWithRedirects(rawUrl, headers);
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    res.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        res.destroy(new Error('Resposta de atualização muito grande.'));
        return;
      }
      chunks.push(c);
    });
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
      if (res.statusCode < 200 || res.statusCode >= 300) {
        let errMsg = `HTTP ${res.statusCode}`;
        try {
          const parsed = JSON.parse(text);
          if (parsed?.message) errMsg = `${errMsg}: ${parsed.message}`;
        } catch {}
        const err = new Error(errMsg);
        err.statusCode = res.statusCode;
        return reject(err);
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('Resposta JSON inválida do servidor de atualizações.'));
      }
    });
    res.on('error', reject);
  });
}

class AutoUpdater {
  constructor({ dataDir, onStatusChange = null } = {}) {
    this.dataDir = dataDir;
    this.updatesDir = path.join(dataDir, 'updates');
    this.configFile = path.join(dataDir, 'update-config.json');
    this.onStatusChange = typeof onStatusChange === 'function' ? onStatusChange : () => {};
    this.config = this.loadConfig();
    this.activeDownload = null;
    this.state = {
      currentVersion: CURRENT_VERSION,
      status: this.config.githubRepo ? 'idle' : 'unconfigured',
      githubRepo: this.config.githubRepo,
      hasToken: Boolean(this.config.githubToken),
      autoCheck: this.config.autoCheck !== false,
      latestVersion: null,
      releaseName: '',
      releaseNotes: '',
      publishedAt: '',
      releaseUrl: '',
      assetName: '',
      assetSize: 0,
      downloadUrl: '',
      downloadApiUrl: '',
      expectedSha256: '',
      downloadedBytes: 0,
      totalBytes: 0,
      progress: 0,
      downloadedFile: '',
      lastCheckedAt: 0,
      error: '',
      isPackagedApp: Boolean(process.env.WPP_INSTALL_DIR || fs.existsSync(path.join(__dirname, '..', '..', 'CentralZap24h.exe'))),
    };
  }

  loadConfig() {
    let saved = {};
    try {
      if (fs.existsSync(this.configFile)) {
        saved = JSON.parse(fs.readFileSync(this.configFile, 'utf8')) || {};
      }
    } catch {}
    const repo = String(saved.githubRepo || DEFAULT_GITHUB_REPO || '').trim();
    const rawToken = String(saved.githubToken || '').trim();
    const token = String(decryptSecret(rawToken) || process.env.WPP_GITHUB_TOKEN || '').trim();
    const autoCheck = saved.autoCheck !== undefined ? Boolean(saved.autoCheck) : true;
    if (rawToken && !isEncryptedSecret(rawToken)) {
      try {
        if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
        fs.writeFileSync(
          this.configFile,
          JSON.stringify({ githubRepo: repo, githubToken: encryptSecret(decryptSecret(rawToken)), autoCheck }, null, 2),
          { mode: 0o600 }
        );
      } catch {}
    }
    return { githubRepo: repo, githubToken: token, autoCheck };
  }

  saveConfig({ githubRepo, githubToken, autoCheck } = {}) {
    const nextRepo = githubRepo !== undefined ? String(githubRepo || '').trim() : this.config.githubRepo;
    if (nextRepo && !isValidGithubRepo(nextRepo)) {
      throw new Error('Repositório GitHub inválido. Use o formato "usuario/repositorio" (ex.: foxprotege/centralzap-24h).');
    }
    const nextAuto = autoCheck !== undefined ? Boolean(autoCheck) : this.config.autoCheck;
    let nextToken = this.config.githubToken;
    if (githubToken !== undefined) {
      const cleaned = String(githubToken || '').trim();
      if (cleaned === '__CLEAR__') nextToken = '';
      else if (cleaned.length > 0) nextToken = cleaned;
    }

    this.config = { githubRepo: nextRepo, githubToken: nextToken, autoCheck: nextAuto };
    try {
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      const persisted = {
        ...this.config,
        githubToken: encryptSecret(this.config.githubToken),
      };
      fs.writeFileSync(this.configFile, JSON.stringify(persisted, null, 2), { mode: 0o600 });
    } catch (err) {
      throw new Error('Não foi possível salvar a configuração de atualização: ' + err.message);
    }

    this.patchState({
      githubRepo: this.config.githubRepo,
      hasToken: Boolean(this.config.githubToken),
      autoCheck: this.config.autoCheck,
      status: this.config.githubRepo ? (this.state.status === 'unconfigured' ? 'idle' : this.state.status) : 'unconfigured',
      error: '',
    });
    return this.getPublicState();
  }

  getPublicState() {
    return {
      currentVersion: this.state.currentVersion,
      status: this.state.status,
      githubRepo: this.state.githubRepo,
      hasToken: this.state.hasToken,
      autoCheck: this.state.autoCheck,
      latestVersion: this.state.latestVersion,
      releaseName: this.state.releaseName,
      releaseNotes: this.state.releaseNotes,
      publishedAt: this.state.publishedAt,
      releaseUrl: this.state.releaseUrl,
      assetName: this.state.assetName,
      assetSize: this.state.assetSize,
      expectedSha256: this.state.expectedSha256 ? `${this.state.expectedSha256.slice(0, 12)}...` : '',
      hasSha256: Boolean(this.state.expectedSha256),
      downloadedBytes: this.state.downloadedBytes,
      totalBytes: this.state.totalBytes,
      progress: this.state.progress,
      readyToInstall: this.state.status === 'ready' && Boolean(this.state.downloadedFile && fs.existsSync(this.state.downloadedFile)),
      lastCheckedAt: this.state.lastCheckedAt,
      error: this.state.error,
      isPackagedApp: this.state.isPackagedApp,
    };
  }

  patchState(patch, emit = true) {
    Object.assign(this.state, patch);
    if (emit) this.onStatusChange(this.getPublicState());
  }

  getApiHeaders(extra = {}) {
    const h = { Accept: 'application/vnd.github+json', ...extra };
    if (this.config.githubToken) h.Authorization = `Bearer ${this.config.githubToken}`;
    return h;
  }

  async checkForUpdates({ silent = false } = {}) {
    if (this.state.status === 'downloading' || this.state.status === 'installing') {
      return this.getPublicState();
    }
    const testApiUrl = process.env.NODE_ENV === 'test' ? process.env.WPP_UPDATER_TEST_URL || '' : '';
    const repo = this.config.githubRepo;
    if (!repo && !testApiUrl) {
      this.patchState({ status: 'unconfigured', error: '' }, !silent);
      return this.getPublicState();
    }

    this.patchState({ status: 'checking', error: '' }, !silent);
    const apiUrl = testApiUrl || `https://api.github.com/repos/${repo}/releases/latest`;

    try {
      let release = null;
      let manifest = null;

      // For public repos without a token, fetch latest.json directly to avoid api.github.com's 60 req/h IP rate limit
      if (!testApiUrl && !this.config.githubToken && repo) {
        try {
          const directManifest = await fetchJson(`https://github.com/${repo}/releases/latest/download/latest.json`, {}, 512 * 1024);
          if (directManifest && normalizeVersion(directManifest.version) && /\.exe$/i.test(String(directManifest.file || ''))) {
            manifest = directManifest;
            const v = normalizeVersion(directManifest.version);
            const safeFile = path.basename(String(directManifest.file)).replace(/[^a-zA-Z0-9._-]/g, '_');
            release = {
              tag_name: `v${v}`,
              name: `CentralZap 24h v${v}`,
              body: String(directManifest.notes || ''),
              published_at: String(directManifest.releasedAt || ''),
              html_url: `https://github.com/${repo}/releases/tag/v${v}`,
              assets: [
                {
                  name: safeFile,
                  size: Number(directManifest.size || 0),
                  browser_download_url: `https://github.com/${repo}/releases/download/v${v}/${encodeURIComponent(safeFile)}`,
                  url: '',
                },
              ],
            };
          }
        } catch {}
      }

      if (!release) {
        release = await fetchJson(apiUrl, this.getApiHeaders());
      }
      const assets = Array.isArray(release.assets) ? release.assets : [];

      // Look for CentralZap24h-Setup-*.exe asset
      const setupAsset =
        assets.find((a) => /^CentralZap24h[-_.]Setup.*\.exe$/i.test(String(a.name || ''))) ||
        assets.find((a) => /setup.*\.exe$/i.test(String(a.name || ''))) ||
        assets.find((a) => /\.exe$/i.test(String(a.name || '')));

      // Optional latest.json manifest for SHA-256 verification and structured release notes
      const manifestAsset = assets.find((a) => /^latest\.json$/i.test(String(a.name || '')));
      if (!manifest && manifestAsset) {
        try {
          const manifestUrl = this.config.githubToken && manifestAsset.url ? manifestAsset.url : manifestAsset.browser_download_url;
          const mHeaders = this.config.githubToken && manifestAsset.url
            ? this.getApiHeaders({ Accept: 'application/octet-stream' })
            : {};
          manifest = await fetchJson(manifestUrl, mHeaders, 512 * 1024);
        } catch {}
      }

      const latestVersion = normalizeVersion(manifest?.version || release.tag_name || release.name || '');
      if (!latestVersion) {
        throw new Error('Release encontrada no GitHub não possui número de versão válido (ex.: v1.2.0).');
      }

      // Extract SHA-256 from latest.json OR GitHub native asset.digest ("sha256:...")
      let expectedSha256 = String(manifest?.sha256 || '').trim().toLowerCase();
      if (!expectedSha256 && setupAsset?.digest && String(setupAsset.digest).startsWith('sha256:')) {
        expectedSha256 = String(setupAsset.digest).slice(7).trim().toLowerCase();
      }
      if (expectedSha256 && !/^[a-f0-9]{64}$/.test(expectedSha256)) expectedSha256 = '';

      const isNewer = compareSemver(latestVersion, CURRENT_VERSION) > 0;
      const now = Date.now();

      if (!isNewer) {
        this.patchState({
          status: 'up-to-date',
          latestVersion,
          releaseName: String(release.name || `v${latestVersion}`),
          releaseNotes: String(manifest?.notes || release.body || '').trim(),
          publishedAt: String(release.published_at || manifest?.releasedAt || ''),
          releaseUrl: String(release.html_url || ''),
          assetName: setupAsset?.name || '',
          assetSize: Number(setupAsset?.size || 0),
          downloadUrl: '',
          downloadApiUrl: '',
          expectedSha256,
          downloadedBytes: 0,
          totalBytes: 0,
          progress: 0,
          lastCheckedAt: now,
          error: '',
        });
        return this.getPublicState();
      }

      if (!setupAsset) {
        throw new Error(`Nova versão v${latestVersion} encontrada, mas o arquivo CentralZap24h-Setup-${latestVersion}.exe não foi anexado na Release.`);
      }

      // Check if already downloaded and verified on disk
      const safeName = path.basename(String(setupAsset.name)).replace(/[^a-zA-Z0-9._-]/g, '_');
      const cachedPath = path.join(this.updatesDir, safeName);
      let alreadyReady = false;
      if (fs.existsSync(cachedPath)) {
        try {
          const st = fs.statSync(cachedPath);
          if (st.size > 1024 * 1024 && (!setupAsset.size || st.size === Number(setupAsset.size))) {
            if (!expectedSha256) {
              alreadyReady = true;
            } else {
              const h = crypto.createHash('sha256').update(fs.readFileSync(cachedPath)).digest('hex');
              alreadyReady = h === expectedSha256;
            }
          }
        } catch {}
      }

      this.patchState({
        status: alreadyReady ? 'ready' : 'available',
        latestVersion,
        releaseName: String(release.name || `CentralZap 24h v${latestVersion}`),
        releaseNotes: String(manifest?.notes || release.body || '').trim(),
        publishedAt: String(release.published_at || manifest?.releasedAt || ''),
        releaseUrl: String(release.html_url || ''),
        assetName: safeName,
        assetSize: Number(setupAsset.size || manifest?.size || 0),
        downloadUrl: String(setupAsset.browser_download_url || ''),
        downloadApiUrl: String(setupAsset.url || ''),
        expectedSha256,
        downloadedBytes: alreadyReady ? Number(setupAsset.size || 0) : 0,
        totalBytes: Number(setupAsset.size || manifest?.size || 0),
        progress: alreadyReady ? 100 : 0,
        downloadedFile: alreadyReady ? cachedPath : '',
        lastCheckedAt: now,
        error: '',
      });
      return this.getPublicState();
    } catch (err) {
      let friendly = err?.message || 'Erro ao verificar atualizações.';
      if (err?.statusCode === 404) {
        friendly = 'Nenhuma Release publicada neste repositório GitHub (ou repositório privado sem token).';
      } else if (err?.statusCode === 401 || err?.statusCode === 403) {
        friendly = 'Acesso negado pelo GitHub (verifique o Token ou o limite de requisições).';
      }
      this.patchState({
        status: 'error',
        lastCheckedAt: Date.now(),
        error: friendly,
      });
      return this.getPublicState();
    }
  }

  async downloadUpdate() {
    if (this.state.status === 'ready' && this.state.downloadedFile && fs.existsSync(this.state.downloadedFile)) {
      return this.getPublicState();
    }
    if (this.activeDownload) return this.activeDownload;
    if (this.state.status !== 'available' && this.state.status !== 'error') {
      await this.checkForUpdates();
    }
    if (!this.state.downloadUrl && !this.state.downloadApiUrl) {
      throw new Error('Nenhuma atualização disponível para baixar.');
    }

    const useApiAsset = Boolean(this.config.githubToken && this.state.downloadApiUrl);
    const targetUrl = useApiAsset ? this.state.downloadApiUrl : this.state.downloadUrl;
    const headers = useApiAsset ? this.getApiHeaders({ Accept: 'application/octet-stream' }) : {};

    if (!fs.existsSync(this.updatesDir)) fs.mkdirSync(this.updatesDir, { recursive: true });
    const safeName = path.basename(this.state.assetName || `CentralZap24h-Setup-${this.state.latestVersion}.exe`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const finalPath = path.join(this.updatesDir, safeName);
    const partPath = `${finalPath}.part`;

    this.patchState({
      status: 'downloading',
      downloadedBytes: 0,
      totalBytes: this.state.assetSize || 0,
      progress: 0,
      error: '',
    });

    this.activeDownload = (async () => {
      try {
        const res = await requestWithRedirects(targetUrl, headers);
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          throw new Error(`Falha ao baixar instalador (HTTP ${res.statusCode}).`);
        }
        const total = Number(res.headers['content-length'] || this.state.assetSize || 0);
        const hash = crypto.createHash('sha256');
        const ws = fs.createWriteStream(partPath);

        let downloaded = 0;
        let lastEmit = 0;

        await new Promise((resolve, reject) => {
          res.on('data', (chunk) => {
            downloaded += chunk.length;
            hash.update(chunk);
            const now = Date.now();
            if (now - lastEmit >= 250 || (total > 0 && downloaded >= total)) {
              lastEmit = now;
              const pct = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 0;
              this.patchState({ downloadedBytes: downloaded, totalBytes: total, progress: pct });
            }
          });
          res.on('error', (err) => {
            ws.destroy();
            reject(err);
          });
          ws.on('error', reject);
          ws.on('finish', resolve);
          res.pipe(ws);
        });

        this.patchState({ status: 'verifying', downloadedBytes: downloaded, totalBytes: total || downloaded, progress: 100 });

        // Verify PE/MZ executable signature
        const fd = fs.openSync(partPath, 'r');
        const magic = Buffer.alloc(2);
        fs.readSync(fd, magic, 0, 2, 0);
        fs.closeSync(fd);
        if (magic[0] !== 0x4d || magic[1] !== 0x5a) {
          throw new Error('O arquivo baixado não é um instalador Windows válido (.exe).');
        }

        const actualSha256 = hash.digest('hex').toLowerCase();
        if (this.state.expectedSha256 && actualSha256 !== this.state.expectedSha256) {
          throw new Error('Verificação de integridade SHA-256 falhou! Download descartado por segurança.');
        }

        if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
        fs.renameSync(partPath, finalPath);

        this.patchState({
          status: 'ready',
          downloadedFile: finalPath,
          downloadedBytes: downloaded,
          totalBytes: total || downloaded,
          progress: 100,
          error: '',
        });
        return this.getPublicState();
      } catch (err) {
        try {
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
        } catch {}
        this.patchState({
          status: 'error',
          progress: 0,
          error: err?.message || 'Falha no download da atualização.',
        });
        throw err;
      } finally {
        this.activeDownload = null;
      }
    })();

    return this.activeDownload;
  }

  installUpdateAndRestart({ onBeforeExit = null } = {}) {
    if (this.state.status !== 'ready' || !this.state.downloadedFile || !fs.existsSync(this.state.downloadedFile)) {
      throw new Error('Baixe a atualização primeiro antes de instalar.');
    }

    const setupExe = path.resolve(this.state.downloadedFile);
    const updatesRoot = path.resolve(this.updatesDir);
    if (!setupExe.startsWith(updatesRoot + path.sep)) {
      throw new Error('Caminho do instalador inválido.');
    }

    const installDir = path.resolve(process.env.WPP_INSTALL_DIR || path.join(__dirname, '..', '..')).replace(/[\\/]+$/, '');
    const launcherPid = Number(process.env.WPP_LAUNCHER_PID || 0);
    const nodePid = process.pid;
    const targetVersion = String(this.state.latestVersion || '').trim();
    const healthPort = Number(process.env.PORT || 3456);

    this.patchState({ status: 'installing', error: '' });

    // Self-cleaning PowerShell updater script with native WinForms dark progress window
    const scriptPath = path.join(this.updatesDir, 'apply-update.ps1');
    const vbsPath = path.join(this.updatesDir, 'apply-update.vbs');
    const escPs = (s) => String(s).replace(/'/g, "''");
    const escVbs = (s) => String(s).replace(/"/g, '""');
    const psScript = `$ErrorActionPreference = 'SilentlyContinue'
$setupExe = '${escPs(setupExe)}'
$installDir = '${escPs(installDir)}'
$targetVersion = '${escPs(targetVersion)}'
$healthPort = ${healthPort}
$launcherPid = ${launcherPid}
$nodePid = ${nodePid}
$vbsPath = '${escPs(vbsPath)}'
$updatesDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$logFile = Join-Path $updatesDir 'update.log'

function Write-UpdLog($msg) {
  try {
    Add-Content -LiteralPath $logFile -Value ("[" + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "] " + $msg) -Encoding UTF8
  } catch {}
}

$form = $null
$lblStatus = $null
try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'CentralZap 24h - Atualizacao'
  $form.Size = New-Object System.Drawing.Size(440, 175)
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.TopMost = $true
  $form.ControlBox = $false
  $form.BackColor = [System.Drawing.Color]::FromArgb(17, 27, 33)
  $form.ForeColor = [System.Drawing.Color]::FromArgb(233, 237, 239)

  $lblTitle = New-Object System.Windows.Forms.Label
  $verLabel = if ($targetVersion) { " v$targetVersion" } else { '' }
  $lblTitle.Text = "Atualizando CentralZap 24h$verLabel..."
  $lblTitle.Font = New-Object System.Drawing.Font('Segoe UI', 11.5, [System.Drawing.FontStyle]::Bold)
  $lblTitle.Location = New-Object System.Drawing.Point(22, 18)
  $lblTitle.Size = New-Object System.Drawing.Size(390, 26)
  $lblTitle.ForeColor = [System.Drawing.Color]::FromArgb(0, 168, 132)
  $form.Controls.Add($lblTitle)

  $lblStatus = New-Object System.Windows.Forms.Label
  $lblStatus.Text = '1/3 Encerrando instancia atual com seguranca...'
  $lblStatus.Font = New-Object System.Drawing.Font('Segoe UI', 9.25)
  $lblStatus.Location = New-Object System.Drawing.Point(22, 52)
  $lblStatus.Size = New-Object System.Drawing.Size(390, 32)
  $lblStatus.ForeColor = [System.Drawing.Color]::FromArgb(209, 215, 219)
  $form.Controls.Add($lblStatus)

  $bar = New-Object System.Windows.Forms.ProgressBar
  $bar.Style = 'Marquee'
  $bar.MarqueeAnimationSpeed = 25
  $bar.Location = New-Object System.Drawing.Point(22, 92)
  $bar.Size = New-Object System.Drawing.Size(380, 16)
  $form.Controls.Add($bar)

  $lblNote = New-Object System.Windows.Forms.Label
  $lblNote.Text = 'Seus dados, conversas e sessoes WhatsApp estao 100% preservados.'
  $lblNote.Font = New-Object System.Drawing.Font('Segoe UI', 8.0)
  $lblNote.Location = New-Object System.Drawing.Point(22, 114)
  $lblNote.Size = New-Object System.Drawing.Size(390, 18)
  $lblNote.ForeColor = [System.Drawing.Color]::FromArgb(134, 150, 160)
  $form.Controls.Add($lblNote)

  $form.Show()
  [System.Windows.Forms.Application]::DoEvents()
} catch {
  $form = $null
}

function Set-UpdStatus($text) {
  if ($lblStatus -ne $null) {
    try {
      $lblStatus.Text = $text
      [System.Windows.Forms.Application]::DoEvents()
    } catch {}
  }
}

function Sleep-Responsive($ms) {
  $elapsed = 0
  while ($elapsed -lt $ms) {
    Start-Sleep -Milliseconds 120
    $elapsed += 120
    if ($form -ne $null) {
      try { [System.Windows.Forms.Application]::DoEvents() } catch {}
    }
  }
}

Write-UpdLog "Iniciando atualizacao: $setupExe -> $installDir (launcher=$launcherPid node=$nodePid target=$targetVersion)"

# 1. Wait up to 12s for CentralZap24h.exe and node.exe to shut down cleanly
for ($i = 0; $i -lt 24; $i++) {
  $lAlive = ($launcherPid -gt 0) -and (Get-Process -Id $launcherPid -ErrorAction SilentlyContinue)
  $nAlive = Get-Process -Id $nodePid -ErrorAction SilentlyContinue
  if (-not $lAlive -and -not $nAlive) { break }
  Sleep-Responsive 500
}
if ($launcherPid -gt 0) { Stop-Process -Id $launcherPid -Force -ErrorAction SilentlyContinue }
Stop-Process -Id $nodePid -Force -ErrorAction SilentlyContinue
$tokensPrefix = (Join-Path $installDir 'data\\tokens') + '\\'
Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($tokensPrefix, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Sleep-Responsive 800
Write-UpdLog "Processos encerrados. Executando instalador silencioso..."

# 2. Run NSIS installer silently into exact existing install folder (data\\ is 100% preserved!)
$verTxt = if ($targetVersion) { "v$targetVersion " } else { '' }
Set-UpdStatus ("2/3 Instalando atualizacao " + $verTxt + "(seus dados estao 100% preservados)...")
$cmdLine = "/S /D=$installDir"
$proc = Start-Process -FilePath $setupExe -ArgumentList $cmdLine -PassThru
if ($proc -ne $null) {
  while (-not $proc.HasExited) {
    Sleep-Responsive 150
  }
}
$exitCode = if ($proc -ne $null) { $proc.ExitCode } else { -1 }
Write-UpdLog ("Instalador finalizado com codigo: " + $exitCode)

if ($exitCode -ne 0) {
  try {
    if ($form -ne $null) { $form.Close(); $form.Dispose() }
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show("O instalador retornou erro (codigo $exitCode). Verifique data\\updates\\update.log.", 'CentralZap 24h - Falha na Atualizacao', 'OK', 'Warning') | Out-Null
  } catch {}
} else {
  # 3. Ensure CentralZap24h.exe is running after update and wait for /api/health
  Set-UpdStatus '3/3 Iniciando CentralZap 24h atualizado...'
  Sleep-Responsive 3000
  $exePath = Join-Path $installDir 'CentralZap24h.exe'
  $running = Get-Process -Name 'CentralZap24h' -ErrorAction SilentlyContinue
  if (-not $running -and (Test-Path $exePath)) {
    Write-UpdLog "Reabrindo $exePath"
    try { Start-Process -FilePath $exePath } catch { Start-Process 'explorer.exe' -ArgumentList ('"' + $exePath + '"') }
  } else {
    Write-UpdLog "CentralZap24h ja esta em execucao."
  }

  for ($w = 0; $w -lt 40; $w++) {
    try {
      $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$healthPort/api/health" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
      if ($resp.StatusCode -eq 200) {
        Write-UpdLog "Servidor respondeu /api/health OK apos atualizacao."
        break
      }
    } catch {}
    Sleep-Responsive 500
  }

  try {
    if ($form -ne $null) { $form.Close(); $form.Dispose() }
  } catch {}
}

# 4. Clean up downloaded installers and helper scripts
Start-Sleep -Seconds 2
Get-ChildItem -LiteralPath $updatesDir -Filter 'CentralZap24h-Setup-*.exe' -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $setupExe -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $vbsPath -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
`;
    fs.writeFileSync(scriptPath, psScript, 'utf8');

    // Launch via wscript.exe (WScript.Shell.Run ..., 0, False) because Node's
    // spawn('powershell.exe', ..., { detached: true, windowsHide: true }) makes
    // PowerShell 5.1 exit immediately with code 0 on Windows without running -File.
    const vbsScript = `CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File ""${escVbs(scriptPath)}""", 0, False\r\n`;
    fs.writeFileSync(vbsPath, vbsScript, 'utf8');

    const launchCmdFallback = () => {
      try {
        const fb = spawn(
          'cmd.exe',
          ['/d', '/c', 'start', '""', '/min', 'powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
          { detached: true, stdio: 'ignore', windowsHide: true }
        );
        fb.unref();
      } catch {}
    };

    try {
      const child = spawn('wscript.exe', ['//nologo', vbsPath], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.on('error', () => launchCmdFallback());
      child.unref();
    } catch {
      launchCmdFallback();
    }

    if (typeof onBeforeExit === 'function') {
      setTimeout(() => onBeforeExit(), 300);
    }

    return { ok: true, installing: true, version: this.state.latestVersion };
  }

  startBackgroundChecks() {
    if (process.env.NODE_ENV === 'test') return;
    setTimeout(() => {
      if (this.config.autoCheck && this.config.githubRepo) {
        this.checkForUpdates({ silent: true }).catch(() => {});
      }
    }, 30 * 1000);
    setInterval(() => {
      if (this.config.autoCheck && this.config.githubRepo) {
        this.checkForUpdates({ silent: true }).catch(() => {});
      }
    }, 6 * 60 * 60 * 1000);
  }
}

module.exports = {
  AutoUpdater,
  CURRENT_VERSION,
  compareSemver,
  normalizeVersion,
  isValidGithubRepo,
  isAllowedUpdateUrl,
};
