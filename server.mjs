import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const HOST = '127.0.0.1';
const PORT = Number(process.env.AGY_OPENER_PORT || 18765);
const TOKEN_FILE = path.join(__dirname, 'token.txt');
const LOG_FILE = path.join(__dirname, 'opener.log');
const FOCUS_HELPER = path.join(__dirname, 'focus-explorer.exe');

// Block executable/script extensions on /open; /reveal only highlights in Explorer.
const BLOCKED_OPEN_EXTS = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.msp', '.msu', '.scr', '.pif',
  '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.js', '.jse', '.mjs', '.cjs',
  '.wsf', '.wsh', '.hta', '.cpl', '.reg', '.inf', '.lnk', '.jar', '.py',
  '.pyw', '.sh', '.dll', '.sys', '.ocx'
]);

function logLine(msg) {
  try {
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    fs.appendFileSync(LOG_FILE, line, 'utf8');
  } catch {
    // ignore logging errors
  }
}

function loadOrCreateToken() {
  if (fs.existsSync(TOKEN_FILE)) {
    const existing = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (existing.length >= 16) return existing;
  }
  const generated = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(TOKEN_FILE, generated, { encoding: 'utf8', mode: 0o600 });
  return generated;
}

const AUTH_TOKEN = loadOrCreateToken();
const AUTH_TOKEN_BUF = Buffer.from(AUTH_TOKEN, 'utf8');

function verifyToken(candidate) {
  if (typeof candidate !== 'string') return false;
  const buf = Buffer.from(candidate, 'utf8');
  if (buf.length !== AUTH_TOKEN_BUF.length) return false;
  return crypto.timingSafeEqual(buf, AUTH_TOKEN_BUF);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendHtml(res, status, { title, badge, targetPath, note, autoClose = false, revealHref = '' }) {
  const safeTitle = escapeHtml(title);
  const safeBadge = escapeHtml(badge);
  const safePath = escapeHtml(targetPath || '');
  const safeNote = escapeHtml(note || '');
  const revealBtn = revealHref
    ? `<p style="margin-top:16px"><a class="btn" href="${escapeHtml(revealHref)}">改用资源管理器定位该文件</a></p>`
    : '';
  const closeScript = autoClose
    ? `<script>setTimeout(() => { try { window.close(); } catch {} }, 450);</script>`
    : '';

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle}</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    font-family: "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
    background: Canvas; color: CanvasText;
  }
  .card {
    max-width: 560px; width: calc(100% - 32px); padding: 24px 28px;
    border-radius: 12px; border: 1px solid color-mix(in srgb, CanvasText 15%, transparent);
    background: color-mix(in srgb, Canvas 94%, CanvasText 6%);
  }
  .badge {
    display: inline-block; font-size: 12px; font-weight: 600;
    padding: 3px 10px; border-radius: 999px;
    background: color-mix(in srgb, #2563eb 16%, transparent); color: #2563eb;
  }
  h1 { margin: 12px 0 8px; font-size: 18px; font-weight: 600; }
  .path {
    margin: 10px 0; padding: 10px 12px; border-radius: 8px; word-break: break-all;
    font-family: Consolas, "Cascadia Mono", monospace; font-size: 13px;
    background: color-mix(in srgb, CanvasText 7%, transparent);
  }
  .note { margin: 10px 0 0; font-size: 13px; opacity: 0.75; }
  .btn {
    display: inline-block; padding: 8px 14px; border-radius: 8px; text-decoration: none;
    background: #2563eb; color: #fff; font-size: 13px;
  }
</style>
</head>
<body>
  <div class="card">
    <span class="badge">${safeBadge}</span>
    <h1>${safeTitle}</h1>
    ${safePath ? `<div class="path">${safePath}</div>` : ''}
    ${safeNote ? `<p class="note">${safeNote}</p>` : ''}
    ${revealBtn}
  </div>
  ${closeScript}
</body>
</html>`;

  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(html);
}

function validateTargetPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') {
    return { error: '缺少 path 参数', status: 400 };
  }
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('"') || /[\r\n\0]/.test(trimmed)) {
    return { error: '路径包含非法字符', status: 400 };
  }
  if (!path.isAbsolute(trimmed)) {
    return { error: '仅接受绝对路径', status: 400 };
  }
  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved)) {
    return { error: '目标文件或目录不存在', status: 404, resolved };
  }
  const stat = fs.statSync(resolved);
  return { resolved, isDirectory: stat.isDirectory() };
}

function focusExplorerFolder(folderPath) {
  return new Promise((resolve) => {
    if (!fs.existsSync(FOCUS_HELPER)) {
      resolve({ ok: false, skipped: true });
      return;
    }
    execFile(
      FOCUS_HELPER,
      [folderPath],
      { windowsHide: true, timeout: 6000 },
      (err, stdout) => {
        if (stdout) {
          try {
            resolve(JSON.parse(stdout.trim()));
            return;
          } catch { }
        }
        resolve({ ok: false, error: err ? err.message : 'parse_failed' });
      }
    );
  });
}

function revealInExplorer(resolved, isDirectory) {
  const args = isDirectory ? [`"${resolved}"`] : [`/select,"${resolved}"`];
  const child = spawn('explorer.exe', args, {
    shell: false,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    windowsVerbatimArguments: true,
  });
  child.unref();
}

function openWithDefaultApp(resolved, isDirectory) {
  if (isDirectory) {
    revealInExplorer(resolved, true);
    return;
  }
  // Invoke explorer.exe directly with the file path so Windows ShellExecute opens
  // the file in its default viewer — avoids spawning hidden powershell.exe / cmd.exe.
  const child = spawn('explorer.exe', [`"${resolved}"`], {
    shell: false,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    windowsVerbatimArguments: true,
  });
  child.unref();
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    const pathname = reqUrl.pathname;

    if (pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        port: PORT,
        uptimeSec: Math.floor(process.uptime()),
      });
    }

    if (pathname !== '/reveal' && pathname !== '/open') {
      return sendJson(res, 404, { ok: false, error: 'Not Found' });
    }

    const token = reqUrl.searchParams.get('token') || '';
    if (!verifyToken(token)) {
      logLine(`DENY 403 invalid token for ${pathname}`);
      return sendHtml(res, 403, {
        title: '访问被拒绝（Token 无效）',
        badge: '403 安全拦截',
        note: '缺少或错误匹配本机 token，已拦截该请求。',
      });
    }

    const rawPath = reqUrl.searchParams.get('path') || '';
    const check = validateTargetPath(rawPath);
    if (check.error) {
      logLine(`ERR ${check.status} ${pathname} path=${rawPath} (${check.error})`);
      return sendHtml(res, check.status, {
        title: check.error,
        badge: `HTTP ${check.status}`,
        targetPath: check.resolved || rawPath,
      });
    }

    const { resolved, isDirectory } = check;
    const silent = reqUrl.searchParams.get('format') === 'json';

    if (pathname === '/reveal') {
      revealInExplorer(resolved, isDirectory);
      const folderToFocus = isDirectory ? resolved : path.dirname(resolved);
      if (silent) {
        const focus = await focusExplorerFolder(folderToFocus);
        logLine(`REVEAL ok ${resolved} focus=${JSON.stringify(focus)}`);
        return sendJson(res, 200, { ok: true, action: 'reveal', path: resolved, focus });
      }
      // Browser click path: wait briefly so Edge finishes taking focus, then lift Explorer above Edge
      setTimeout(() => {
        focusExplorerFolder(folderToFocus).then((focus) => {
          logLine(`REVEAL_CLICK_FOCUS ${resolved} focus=${JSON.stringify(focus)}`);
        });
      }, 150);
      logLine(`REVEAL ok ${resolved}`);
      return sendHtml(res, 200, {
        title: isDirectory ? '已在资源管理器打开文件夹' : '已在资源管理器定位并选中文件',
        badge: 'Local Opener',
        targetPath: resolved,
        note: '已将资源管理器置顶到最前台，如浏览器未自动关闭此标签页，可直接关闭。',
        autoClose: true,
      });
    }

    // pathname === '/open'
    if (!isDirectory) {
      const ext = path.extname(resolved).toLowerCase();
      if (BLOCKED_OPEN_EXTS.has(ext)) {
        logLine(`BLOCKED_EXT ${ext} ${resolved}`);
        const revealHref = `/reveal?path=${encodeURIComponent(resolved)}&token=${encodeURIComponent(token)}`;
        return sendHtml(res, 403, {
          title: `安全拦截：禁止直接执行 ${ext} 文件`,
          badge: '403 安全护栏',
          targetPath: resolved,
          note: '/open 仅允许打开文档、图片、视频、网页和文件夹；如需查看该文件请点击下方按钮在资源管理器定位。',
          revealHref,
        });
      }
    }

    openWithDefaultApp(resolved, isDirectory);
    logLine(`OPEN ok ${resolved}`);
    if (silent) {
      return sendJson(res, 200, { ok: true, action: 'open', path: resolved });
    }
    return sendHtml(res, 200, {
      title: isDirectory ? '已打开文件夹' : '已调用默认程序打开文件',
      badge: 'Local Opener',
      targetPath: resolved,
      note: '程序已调起，如浏览器未自动关闭此标签页，可直接关闭。',
      autoClose: true,
    });
  } catch (err) {
    logLine(`FATAL ${err && err.stack ? err.stack : String(err)}`);
    return sendJson(res, 500, { ok: false, error: 'Internal Server Error' });
  }
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    logLine(`Port ${PORT} already in use; exiting cleanly.`);
    process.exit(0);
  }
  logLine(`Server error: ${err}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  logLine(`Started local-opener pid=${process.pid} on http://${HOST}:${PORT}`);
});
