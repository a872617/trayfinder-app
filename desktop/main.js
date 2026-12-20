const { app, BrowserWindow, ipcMain } = require('electron');
const https = require('https');
const path = require('path');
const fs = require('fs');

/* 便携模式：用户数据/缓存放到程序目录下的 data 子文件夹，不写 C 盘 AppData，整体可搬运。
   portable 自解压运行时 exe 在临时目录（退出即清），优先取 PORTABLE_EXECUTABLE_DIR（包所在目录）持久化。 */
if (app.isPackaged) {
  const baseDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
  const dataDir = path.join(baseDir, 'data');
  try { fs.mkdirSync(dataDir, { recursive: true }); } catch (e) {}
  app.setPath('userData', dataDir);
}

/* ===== 云端仓库配置（令牌打包时注入，源码保持占位符） ===== */
const OWNER = 'a872617';
const REPO = 'trayfinder-data';
const BRANCH = 'main';
const DATA_PATH = 'data/tray.json';
const GH_TOKEN = '__GH_TOKEN__';
/* 热更新：启动优先加载线上最新页面，失败/断网时回退到本地打包文件 */
const REMOTE_URL = 'https://a872617.github.io/trayfinder-app/';
/* 壳拉取多源兜底：github.io 常 503，优先 raw + gh-proxy 镜像，逐源尝试 */
const SHELL_SOURCES = [
  'https://raw.githubusercontent.com/a872617/trayfinder-app/main/index.html',
  'https://gh-proxy.com/https://raw.githubusercontent.com/a872617/trayfinder-app/main/index.html',
  'https://a872617.github.io/trayfinder-app/index.html'
];

function apiRequest(method, apiPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = https.request({
      host: 'api.github.com',
      path: apiPath,
      method,
      headers: {
        'Authorization': 'token ' + GH_TOKEN,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'TrayFinder-Desktop',
        'Content-Type': 'application/json',
        'Content-Length': payload ? Buffer.byteLength(payload) : 0
      }
    }, res => {
      let chunks = '';
      res.on('data', d => chunks += d);
      res.on('end', () => {
        let json = null;
        try { json = chunks ? JSON.parse(chunks) : null; } catch (e) {}
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function b64dec(b64) { return Buffer.from(b64, 'base64').toString('utf8'); }

async function cloudGet() {
  const apiPath = `/repos/${OWNER}/${REPO}/contents/${DATA_PATH}`;
  const { status, json } = await apiRequest('GET', apiPath);
  if (status === 404) return { ok: false, message: '云端暂无数据' };
  if (status !== 200) return { ok: false, message: 'HTTP ' + status + (json && json.message ? ': ' + json.message : '') };
  let data = null, ts = 0;
  try { data = JSON.parse(b64dec(json.content)); ts = parseInt(data.ts || '0') || 0; }
  catch (e) { return { ok: false, message: '云端数据格式异常' }; }
  if (!data || !Array.isArray(data.items)) return { ok: false, message: '云端数据为空或格式异常' };
  return { ok: true, ts, data, sha: json.sha };
}

async function cloudPut(payload) {
  const apiPath = `/repos/${OWNER}/${REPO}/contents/${DATA_PATH}`;
  const content = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  let sha = null;
  try { const g = await apiRequest('GET', apiPath); if (g.status === 200) sha = g.json.sha; } catch (e) {}
  const body = { message: 'update tray data @ ' + new Date().toISOString(), content, branch: BRANCH };
  if (sha) body.sha = sha;
  const { status, json } = await apiRequest('PUT', apiPath, body);
  if (status >= 200 && status < 300) return { ok: true };
  return { ok: false, message: 'HTTP ' + status + (json && json.message ? ': ' + json.message : '') };
}

ipcMain.handle('cloud:get', () => cloudGet());
ipcMain.handle('cloud:put', (_e, payload) => cloudPut(payload));

/* ===== 离线缓存：最后一次在线成功更新的壳与数据落盘，离线重启沿用 ===== */
const cacheDir = app.getPath('userData');
const cacheShellFile = path.join(cacheDir, 'shell-cache.html');
const cacheMetaFile = path.join(cacheDir, 'shell-cache.json');
const cacheDataFile = path.join(cacheDir, 'data-cache.json');

function readCacheMeta() {
  try { return JSON.parse(fs.readFileSync(cacheMetaFile, 'utf8')); } catch (e) { return null; }
}
/* 选壳：优先本地缓存壳（最后在线更新版），缺失/损坏才回退打包内置壳 */
function pickShell() {
  const builtin = path.join(__dirname, 'app', 'index.html');
  const builtinBuild = readBuildFromFile(builtin);
  const meta = readCacheMeta();
  if (meta && meta.build > 0 && fs.existsSync(cacheShellFile)) {
    let size = 0;
    try { size = fs.statSync(cacheShellFile).size; } catch (e) { size = 0; }
    const cacheBuild = readBuildFromFile(cacheShellFile);
    if (cacheBuild > 0 && size > 1024) return { file: cacheShellFile, build: cacheBuild };
  }
  return { file: builtin, build: builtinBuild };
}

/* 缓存壳原子落盘：先写临时文件再改名，避免写一半断电/崩溃留下损坏缓存 */
function writeShellCache(html, build) {
  const tmp = cacheShellFile + '.tmp';
  fs.writeFileSync(tmp, html, 'utf8');
  fs.writeFileSync(cacheMetaFile, JSON.stringify({ build, savedAt: Date.now() }), 'utf8');
  try { fs.renameSync(tmp, cacheShellFile); }
  catch (e) { fs.writeFileSync(cacheShellFile, html, 'utf8'); }
}
/* 丢弃损坏/过期的本地缓存壳，回退内置壳 */
function clearShellCache() {
  try { fs.unlinkSync(cacheShellFile); } catch (e) {}
  try { fs.unlinkSync(cacheMetaFile); } catch (e) {}
}

ipcMain.handle('data:readCache', () => {
  try {
    const j = JSON.parse(fs.readFileSync(cacheDataFile, 'utf8'));
    return { ok: true, data: j.data, ts: j.ts, baseTs: j.baseTs };
  } catch (e) { return { ok: false }; }
});
ipcMain.handle('data:writeCache', (_e, payload) => {
  try {
    fs.writeFileSync(cacheDataFile, JSON.stringify(payload), 'utf8');
    return { ok: true };
  } catch (e) { return { ok: false, message: String(e && e.message || e) }; }
});

/* ===== 客户端：自启 / 全屏 / 退出 ===== */
let mainWindow = null;
ipcMain.handle('app:getAutoLaunch', () => ({ enabled: app.getLoginItemSettings().openAtLogin }));
ipcMain.handle('app:setAutoLaunch', (_e, enabled) => {
  app.setLoginItemSettings({ openAtLogin: !!enabled });
  return { enabled: app.getLoginItemSettings().openAtLogin };
});
ipcMain.handle('win:toggleFullscreen', () => {
  if (!mainWindow) return { fullscreen: false };
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
  return { fullscreen: mainWindow.isFullScreen() };
});
ipcMain.handle('win:exitFullscreen', () => {
  if (!mainWindow) return { fullscreen: false };
  const win = mainWindow;
  win.focus();
  const applyBounds = () => {
    if (win.isDestroyed()) return;
    if (win.isMaximized()) win.unmaximize();
    win.setBounds({ x: 80, y: 60, width: 1280, height: 760 });
  };
  // Windows 下退出全屏/最大化都是异步切换，同步的 setBounds 会被系统
  // 按旧尺寸回写覆盖，必须等对应事件完成后再恢复窗口大小。
  if (win.isFullScreen()) {
    win.once('leave-full-screen', applyBounds);
    win.setFullScreen(false);
  } else if (win.isMaximized()) {
    win.once('unmaximize', applyBounds);
    win.unmaximize();
  } else {
    applyBounds();
  }
  setTimeout(() => { if (!win.isDestroyed() && !win.isFullScreen() && !win.isMaximized()) applyBounds(); }, 250);
  return { fullscreen: false };
});
ipcMain.handle('app:quit', () => { app.quit(); return { ok: true }; });
ipcMain.handle('shell:reload', async () => {
  if (!mainWindow) return { ok: false, message: '窗口未就绪' };
  try {
    const html = await fetchShellHtml();
    const m = html.match(/const\s+BUILD\s*=\s*(\d+)/);
    if (!m) throw new Error('远程壳缺少 BUILD 标识');
    const remoteBuild = parseInt(m[1], 10);
    writeShellCache(html, remoteBuild);
    if (!mainWindow.isDestroyed()) mainWindow.loadFile(cacheShellFile).catch(() => {});
    return { ok: true, build: remoteBuild };
  } catch (e) {
    /* 拉取失败/校验不过：丢弃损坏缓存，回退内置壳，避免一直卡在旧缓存 */
    clearShellCache();
    if (!mainWindow.isDestroyed()) mainWindow.reload();
    return { ok: false, message: String((e && e.message) || e) };
  }
});

/* ===== 启动提速：本地壳先渲染秒开，后台静默比对线上 BUILD，更高才切换 ===== */
function readBuildFromFile(p) {
  try { const m = fs.readFileSync(p, 'utf8').match(/const\s+BUILD\s*=\s*(\d+)/); return m ? parseInt(m[1]) : 0; }
  catch (e) { return 0; }
}
function httpGetText(targetUrl, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const req = https.request({
      host: u.hostname, path: u.pathname + u.search, method: 'GET',
      headers: { 'User-Agent': 'TrayFinder-Desktop', 'Accept': 'text/html' },
      timeout: timeoutMs
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return httpGetText(new URL(res.headers.location, u).href, timeoutMs).then(resolve, reject);
      }
      let chunks = ''; res.on('data', d => chunks += d); res.on('end', () => resolve(chunks));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end();
  });
}
async function fetchShellHtml(){
  let lastErr = null;
  for (const u of SHELL_SOURCES) {
    try {
      const html = await httpGetText(u, 8000);
      if (html && /const\s+BUILD\s*=\s*\d+/.test(html)) return html;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('all shell sources failed');
}

async function silentShellCheck(win, currentFile, currentBuild) {
  try {
    const html = await fetchShellHtml();
    const m = html.match(/const\s+BUILD\s*=\s*(\d+)/);
    if (!m) return;
    const remoteBuild = parseInt(m[1], 10);
    if (remoteBuild > currentBuild) {
      /* 落盘成本地缓存壳，再以 file:// 加载，保持同源；离线重启可直接复用 */
      writeShellCache(html, remoteBuild);
      if (!win.isDestroyed()) win.loadFile(cacheShellFile).catch(() => {});
    }
  } catch (e) { /* 离线/超时：保持当前壳 */ }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 760, minWidth: 1024, minHeight: 640,
    fullscreen: true,
    show: false,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: true
    }
  });
  mainWindow = win;
  const builtinFile = path.join(__dirname, 'app', 'index.html');
  const shell = pickShell();
  let booted = false;
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
  const fallback = () => { if (booted) return; booted = true; win.loadFile(builtinFile); };
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (isMain && code !== -3) fallback();   // -3 为导航中止(重载/跳转)，不视为失败
  });
  // 优先加载本地缓存壳（最后在线更新版），缺失/损坏再回退打包内置壳
  win.loadFile(shell.file);
  // 后台静默探活线上壳，BUILD 更高则落盘缓存并切换
  silentShellCheck(win, shell.file, shell.build);
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
