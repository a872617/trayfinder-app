const { app, BrowserWindow, ipcMain } = require('electron');
const https = require('https');
const path = require('path');

/* ===== 云端仓库配置（令牌打包时注入，源码保持占位符） ===== */
const OWNER = 'a872617';
const REPO = 'trayfinder-data';
const BRANCH = 'main';
const DATA_PATH = 'data/tray.json';
const GH_TOKEN = '__GH_TOKEN__';
/* 热更新：启动优先加载线上最新页面，失败/断网时回退到本地打包文件 */
const REMOTE_URL = 'https://a872617.github.io/trayfinder-app/';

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
  try { data = JSON.parse(b64dec(json.content)); ts = parseInt(data.ts || '0') || 0; } catch (e) {}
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
  mainWindow.focus();
  if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  mainWindow.setBounds({ x: 80, y: 60, width: 1280, height: 760 });
  return { fullscreen: false };
});
ipcMain.handle('app:quit', () => { app.quit(); return { ok: true }; });
ipcMain.handle('shell:reload', () => {
  if (mainWindow) mainWindow.loadURL(REMOTE_URL + '?t=' + Date.now()).catch(() => {});
  return { ok: true };
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 760, minWidth: 1024, minHeight: 640,
    fullscreen: true,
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
  const localFile = path.join(__dirname, 'app', 'index.html');
  let booted = false;
  const fallback = () => { if (booted) return; booted = true; win.loadFile(localFile); };
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (isMain && code !== -3) fallback();   // -3 为导航中止(重载/跳转)，不视为失败
  });
  win.loadURL(REMOTE_URL + '?t=' + Date.now()).catch(fallback);
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
