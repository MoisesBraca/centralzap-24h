const fs = require('fs');
const path = require('path');

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatStamp(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}_${pad2(date.getHours())}-${pad2(date.getMinutes())}-${pad2(date.getSeconds())}`;
}

class BackupManager {
  constructor({ db, dataDir }) {
    this.db = db;
    this.dataDir = path.resolve(dataDir);
    this.backupDir = path.join(this.dataDir, 'backups');
    this.enabled = process.env.WPP_BACKUP_ENABLED !== '0';
    this.intervalHours = Math.max(1, Number(process.env.WPP_BACKUP_INTERVAL_HOURS || 24) || 24);
    this.retentionDays = Math.max(1, Number(process.env.WPP_BACKUP_RETENTION_DAYS || 14) || 14);
    this.lastBackup = null;
    this.lastError = '';
    this.timer = null;
    this.bootTimer = null;
  }

  ensureDir() {
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }
  }

  listBackups() {
    if (!fs.existsSync(this.backupDir)) return [];
    const files = fs.readdirSync(this.backupDir)
      .filter((f) => /^centralzap-[\w-]+\.sqlite$/i.test(f));
    const list = [];
    for (const filename of files) {
      const fullPath = path.join(this.backupDir, filename);
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        list.push({
          filename,
          sizeBytes: st.size,
          createdAt: st.mtime.toISOString(),
          mtimeMs: st.mtimeMs,
        });
      } catch {}
    }
    list.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return list.map(({ mtimeMs, ...rest }) => rest);
  }

  pruneOldBackups() {
    if (!fs.existsSync(this.backupDir)) return 0;
    const files = fs.readdirSync(this.backupDir)
      .filter((f) => /^centralzap-[\w-]+\.sqlite$/i.test(f))
      .map((filename) => {
        const fullPath = path.join(this.backupDir, filename);
        try {
          const st = fs.statSync(fullPath);
          return st.isFile() ? { filename, fullPath, mtimeMs: st.mtimeMs } : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    const cutoff = Date.now() - this.retentionDays * 24 * 60 * 60 * 1000;
    let removed = 0;
    for (let i = 0; i < files.length; i++) {
      // Always keep at least the 3 most recent backups
      if (i < 3) continue;
      if (files[i].mtimeMs < cutoff) {
        try {
          fs.unlinkSync(files[i].fullPath);
          removed += 1;
        } catch {}
      }
    }
    return removed;
  }

  runBackup(reason = 'auto') {
    this.ensureDir();
    const stamp = formatStamp(new Date());
    const suffix = reason === 'manual' ? '-manual' : '';
    let filename = `centralzap-${stamp}${suffix}.sqlite`;
    let targetPath = path.resolve(this.backupDir, filename);
    let seq = 1;
    while (fs.existsSync(targetPath) && seq < 50) {
      filename = `centralzap-${stamp}${suffix}-${seq}.sqlite`;
      targetPath = path.resolve(this.backupDir, filename);
      seq += 1;
    }

    // Ensure target stays strictly inside backupDir
    if (!targetPath.startsWith(this.backupDir + path.sep)) {
      throw new Error('Caminho de backup inválido.');
    }

    const safeSqlPath = targetPath.replace(/'/g, "''");
    try {
      this.db.exec(`VACUUM INTO '${safeSqlPath}'`);
      const st = fs.statSync(targetPath);
      const removed = this.pruneOldBackups();
      this.lastBackup = {
        filename,
        sizeBytes: st.size,
        createdAt: new Date().toISOString(),
        reason,
        removedOld: removed,
      };
      this.lastError = '';
      return this.lastBackup;
    } catch (err) {
      this.lastError = err?.message || String(err);
      try {
        if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
      } catch {}
      throw err;
    }
  }

  maybeRunScheduledBackup() {
    if (!this.enabled) return null;
    try {
      const existing = this.listBackups();
      const newestMs = existing[0]?.createdAt ? Date.parse(existing[0].createdAt) : 0;
      const dueMs = this.intervalHours * 60 * 60 * 1000;
      if (!newestMs || Date.now() - newestMs >= dueMs) {
        return this.runBackup('auto');
      }
    } catch (err) {
      console.error('[backup] Falha no backup automático:', err?.message || err);
    }
    return null;
  }

  rotateServerLog(maxBytes = 5 * 1024 * 1024, keep = 3) {
    const logPath = path.join(this.dataDir, 'server.log');
    try {
      if (!fs.existsSync(logPath)) return false;
      const st = fs.statSync(logPath);
      if (st.size < maxBytes) return false;
      for (let i = keep - 1; i >= 1; i--) {
        const src = `${logPath}.${i}`;
        const dst = `${logPath}.${i + 1}`;
        if (fs.existsSync(src)) {
          try { fs.renameSync(src, dst); } catch {}
        }
      }
      try {
        fs.copyFileSync(logPath, `${logPath}.1`);
        fs.truncateSync(logPath, 0);
        return true;
      } catch {
        return false;
      }
    } catch {
      return false;
    }
  }

  start() {
    if (!this.enabled) return;
    if (this.bootTimer || this.timer) return;
    this.bootTimer = setTimeout(() => {
      this.rotateServerLog();
      this.maybeRunScheduledBackup();
    }, 15 * 1000);
    this.bootTimer.unref?.();

    const checkEveryMs = Math.min(60 * 60 * 1000, Math.max(5 * 60 * 1000, (this.intervalHours * 60 * 60 * 1000) / 4));
    this.timer = setInterval(() => {
      this.rotateServerLog();
      this.maybeRunScheduledBackup();
    }, checkEveryMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.bootTimer) {
      clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getStatus() {
    return {
      enabled: this.enabled,
      intervalHours: this.intervalHours,
      retentionDays: this.retentionDays,
      backupDir: this.backupDir,
      lastBackup: this.lastBackup,
      lastError: this.lastError,
      count: this.listBackups().length,
    };
  }
}

module.exports = { BackupManager };
