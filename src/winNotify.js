const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const TOAST_EXE = path.join(__dirname, 'WppToast.exe');
const DEFAULT_ICON = path.join(__dirname, '..', 'public', 'icon.png');

let lastToastAt = 0;

function b64(str) {
  return Buffer.from(String(str || ''), 'utf8').toString('base64');
}

function showWindowsToast({ title, subtitle = '', body = '', imagePath = '', url = 'http://127.0.0.1:3456', ticketId = '', dataDir = '', internalToken = '', force = false }) {
  if (process.platform !== 'win32') return;
  if (!fs.existsSync(TOAST_EXE)) return;

  const now = Date.now();
  if (!force && now - lastToastAt < 900) return;
  lastToastAt = now;

  const imgFile = imagePath && fs.existsSync(imagePath) ? imagePath : fs.existsSync(DEFAULT_ICON) ? DEFAULT_ICON : '';

  try {
    const child = spawn(
      TOAST_EXE,
      [
        b64(String(title || 'Nova mensagem').slice(0, 70)),
        b64(String(subtitle || 'CentralZap 24h').slice(0, 70)),
        b64(String(body || '[Nova mensagem]').slice(0, 180)),
        b64(imgFile),
        b64(url),
        b64(ticketId ? String(ticketId) : ''),
        b64(dataDir ? String(dataDir) : ''),
        b64(internalToken ? String(internalToken) : ''),
      ],
      { detached: true, windowsHide: false, stdio: 'ignore' }
    );
    child.unref();
  } catch {}
}

module.exports = { showWindowsToast };
