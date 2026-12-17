/* ============================================================
 * TrayFinder 云端中转（Cloudflare Worker / 兼容 Vercel/Netlify 函数）
 * 职责：网页不带令牌，由本中转校验口令后代为写 GitHub 数据仓库。
 * 机密 GH_TOKEN 只存在平台 Secret 环境变量，绝不下发到网页、不入库。
 *
 * 环境变量（Secret / Vars）：
 *   GH_TOKEN    [Secret]  GitHub 写令牌（repo 权限）
 *   ADMIN_PWD   [Vars]    网页编辑口令，与网页后台口令一致
 *   OWNER       [Vars]    GitHub 账号
 *   REPO        [Vars]    数据仓库名
 *   BRANCH      [Vars]    分支
 *   DATA_PATH   [Vars]    台账文件路径，如 data/tray.json
 * ============================================================ */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS }
  });
}

function utf8ToBase64(str) {
  const buf = new TextEncoder().encode(str);
  let bin = '';
  buf.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (url.pathname === '/health') return json({ ok: true });
    if (url.pathname !== '/save') return json({ ok: false, message: 'not found' }, 404);
    if (req.method !== 'POST') return json({ ok: false, message: 'method not allowed' }, 405);

    let body;
    try { body = await req.json(); } catch (e) { return json({ ok: false, message: 'bad json' }, 400); }

    if (!body || body.pwd !== env.ADMIN_PWD) return json({ ok: false, message: '口令错误' }, 403);
    const payload = body.payload;
    if (!payload || !Array.isArray(payload.items)) return json({ ok: false, message: '数据格式错误' }, 400);

    const { GH_TOKEN, OWNER, REPO, BRANCH, DATA_PATH } = env;
    if (!GH_TOKEN) return json({ ok: false, message: '中转未配置 GH_TOKEN' }, 500);

    const apiBase = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${DATA_PATH}`;
    const hdr = {
      Authorization: 'token ' + GH_TOKEN,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'TrayFinder-Relay'
    };

    // 先取现有文件 sha（更新时必须带 sha）
    let sha = null;
    try {
      const g = await fetch(apiBase, { headers: hdr });
      if (g.status === 200) { const gj = await g.json(); sha = gj.sha; }
    } catch (e) {}

    const content = utf8ToBase64(JSON.stringify(payload));
    const putBody = {
      message: 'update tray data @ ' + new Date().toISOString(),
      content,
      branch: BRANCH
    };
    if (sha) putBody.sha = sha;

    const p = await fetch(apiBase, {
      method: 'PUT',
      headers: { ...hdr, 'Content-Type': 'application/json' },
      body: JSON.stringify(putBody)
    });

    if (p.status >= 200 && p.status < 300) return json({ ok: true, ts: payload.ts || Date.now() });
    const pt = await p.text();
    return json({ ok: false, message: 'GitHub HTTP ' + p.status + (pt ? ': ' + pt.slice(0, 120) : '') }, 502);
  }
};
