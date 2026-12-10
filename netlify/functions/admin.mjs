/**
 * 管理者画面 (admin.html) の API (Netlify Functions)
 *
 *   GET  /api/admin/status     → { setup: 管理者パスワードがあるか, loggedIn }
 *   POST /api/admin/setup      → { code, password } セットアップコードで管理者パスワードを作る (忘れたときの作り直しにも使う)
 *   POST /api/admin/login      → { password }
 *   POST /api/admin/logout
 *   GET  /api/admin/config     → Discord の設定 (Client Secret の中身は返さない)
 *   POST /api/admin/config     → { clientId, clientSecret?, guildId, roleIds } 保存すると全員ログインし直し
 *   POST /api/admin/test       → Client ID / Client Secret が正しいか Discord に確かめる
 *   POST /api/admin/revoke     → 指南書にログイン中の全員をログアウトさせる
 *   POST /api/admin/password   → { current, next } 管理者パスワードの変更
 */
import {
    ADMIN_COOKIE, ADMIN_HOURS, sign, verify, readCookie, cookieHeader,
    hashPassword, verifyPassword, sha256Hex, redirectUri
} from '../lib/session.mjs';
import {
    loadDiscordConfig, missingSettings, saveDiscordConfig, bumpVersion, sessionSecret,
    loadAdmin, saveAdmin, loadLock, saveLock
} from '../lib/config.mjs';

// セットアップコードの指紋 (SHA-256)。コード自体はサイトのどこにも置かない
const SETUP_CODE_SHA256 = 'e8fc28cbfc3f418a86e16d1c94eb787d8d73cd65f8191c6c91e60e3175f9cfba';

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const SNOWFLAKE = /^\d{15,22}$/;

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }
});

function adminCookie(req, value, maxAge) {
    const secure = new URL(req.url).protocol === 'https:';
    // 管理者の Cookie は、ほかのサイトからのリクエストでは送られないようにする (Strict)
    return cookieHeader(ADMIN_COOKIE, value, { maxAge, secure, sameSite: 'Strict' });
}

async function isAdmin(req) {
    const admin = await loadAdmin();
    if (!admin) return false;
    const payload = await verify(readCookie(req, ADMIN_COOKIE), await sessionSecret());
    // パスワードを変えたら、それまでの管理者ログインは無効にする
    return !!payload && payload.role === 'admin' && payload.pw === admin.changedAt;
}

async function startAdminSession(req, admin) {
    const token = await sign({ role: 'admin', pw: admin.changedAt, exp: Date.now() + ADMIN_HOURS * 3600 * 1000 }, await sessionSecret());
    return adminCookie(req, token, ADMIN_HOURS * 3600);
}

// 総当たり対策: 続けて失敗したら、しばらくログインできないようにする
async function checkLock() {
    const lock = await loadLock();
    if (lock.until > Date.now()) return Math.ceil((lock.until - Date.now()) / 60000);
    return 0;
}

async function recordFail() {
    const lock = await loadLock();
    const fails = (lock.until && lock.until <= Date.now() ? 0 : lock.fails) + 1;
    await saveLock(fails >= MAX_FAILS ? { fails: 0, until: Date.now() + LOCK_MS } : { fails, until: 0 });
}

async function clearFails() {
    await saveLock({ fails: 0, until: 0 });
}

// 全角 (日本語入力のまま打った「６ＹＹＮ」など)・小文字・空白・ハイフンの違いは気にしない
function normalizeCode(code) {
    const raw = String(code || '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return raw.match(/.{1,4}/g)?.join('-') || '';
}

function checkPasswordRule(password) {
    if (typeof password !== 'string' || password.length < 8) return 'パスワードは8文字以上にしてください。';
    if (password.length > 200) return 'パスワードが長すぎます。';
    return null;
}

// POST は JSON だけ受け付ける (ほかのサイトのフォームから勝手に送られないように)
async function readJson(req) {
    if (!(req.headers.get('content-type') || '').includes('application/json')) return null;
    const text = await req.text();
    if (!text) return {};
    try {
        const data = JSON.parse(text);
        return data && typeof data === 'object' ? data : null;
    } catch {
        return null;
    }
}

function configView(cfg, req) {
    return {
        clientId: cfg.clientId,
        clientSecretSet: !!cfg.clientSecret,
        guildId: cfg.guildId,
        roleIds: cfg.roleIds,
        sources: cfg.sources,
        missing: missingSettings(cfg),
        redirectUri: redirectUri(req),
        version: cfg.version
    };
}

async function handle(req, action) {
    if (action === 'status' && req.method === 'GET') {
        return json({ setup: !!(await loadAdmin()), loggedIn: await isAdmin(req) });
    }

    const body = req.method === 'POST' ? await readJson(req) : {};
    if (body === null) return json({ error: '送信内容が正しくありません。' }, 400);

    if (action === 'setup' && req.method === 'POST') {
        const wait = await checkLock();
        if (wait) return json({ error: `失敗が続いたため、${wait}分ほど待ってからお試しください。` }, 429);
        if (await sha256Hex(normalizeCode(body.code)) !== SETUP_CODE_SHA256) {
            await recordFail();
            return json({ error: 'セットアップコードが違います。コピーして貼り付けるか、半角の英数字で入力してください。' }, 403);
        }
        const rule = checkPasswordRule(body.password);
        if (rule) return json({ error: rule }, 400);
        const admin = { password: await hashPassword(body.password), changedAt: Date.now() };
        await saveAdmin(admin);
        await clearFails();
        return json({ ok: true }, 200, { 'Set-Cookie': await startAdminSession(req, admin) });
    }

    if (action === 'login' && req.method === 'POST') {
        const admin = await loadAdmin();
        if (!admin) return json({ error: '先に初期設定をしてください。' }, 400);
        const wait = await checkLock();
        if (wait) return json({ error: `失敗が続いたため、${wait}分ほど待ってからお試しください。` }, 429);
        if (!(await verifyPassword(String(body.password || ''), admin.password))) {
            await recordFail();
            return json({ error: 'パスワードが違います。' }, 403);
        }
        await clearFails();
        return json({ ok: true }, 200, { 'Set-Cookie': await startAdminSession(req, admin) });
    }

    if (action === 'logout' && req.method === 'POST') {
        return json({ ok: true }, 200, { 'Set-Cookie': adminCookie(req, '', 0) });
    }

    // ここから下は管理者だけ
    if (!(await isAdmin(req))) return json({ error: 'ログインしてください。' }, 401);

    if (action === 'config' && req.method === 'GET') {
        return json(configView(await loadDiscordConfig(), req));
    }

    if (action === 'config' && req.method === 'POST') {
        const clientId = String(body.clientId || '').trim();
        const guildId = String(body.guildId || '').trim();
        const roleIds = [...new Set((Array.isArray(body.roleIds) ? body.roleIds : String(body.roleIds || '').split(/[\s,、]+/))
            .map(s => String(s).trim()).filter(Boolean))];
        const errors = [];
        if (clientId && !SNOWFLAKE.test(clientId)) errors.push('Client ID は数字だけで入力してください。');
        if (guildId && !SNOWFLAKE.test(guildId)) errors.push('サーバーID は数字だけで入力してください。');
        if (roleIds.some(r => !SNOWFLAKE.test(r))) errors.push('ロールID は数字だけで入力してください（複数ある場合は改行かカンマで区切る）。');
        if (roleIds.length > 20) errors.push('ロールID は20個までです。');
        const patch = { clientId, guildId, roleIds };
        if (typeof body.clientSecret === 'string' && body.clientSecret.trim()) {
            const secret = body.clientSecret.trim();
            if (secret.length < 16 || secret.length > 100 || /\s/.test(secret)) errors.push('Client Secret の形式が正しくありません。');
            patch.clientSecret = secret;
        }
        if (body.clearClientSecret === true) patch.clientSecret = '';
        if (errors.length) return json({ error: errors.join('\n') }, 400);
        await saveDiscordConfig(patch);
        return json({ ok: true, config: configView(await loadDiscordConfig(), req) });
    }

    if (action === 'test' && req.method === 'POST') {
        const cfg = await loadDiscordConfig();
        if (!cfg.clientId || !cfg.clientSecret) return json({ ok: false, message: 'Client ID と Client Secret を先に保存してください。' });
        // アプリ自身としてトークンを取れるか試す (ユーザーの情報には触れない)
        const res = await fetch('https://discord.com/api/v10/oauth2/token', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Authorization: 'Basic ' + btoa(`${cfg.clientId}:${cfg.clientSecret}`)
            },
            body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'identify' })
        });
        if (res.ok) return json({ ok: true, message: 'Client ID と Client Secret は正しく設定されています。' });
        return json({ ok: false, message: `Discord に接続できませんでした（${res.status}）。Client ID と Client Secret を確認してください。` });
    }

    if (action === 'revoke' && req.method === 'POST') {
        await bumpVersion();
        return json({ ok: true });
    }

    if (action === 'password' && req.method === 'POST') {
        const admin = await loadAdmin();
        if (!(await verifyPassword(String(body.current || ''), admin.password))) return json({ error: '今のパスワードが違います。' }, 403);
        const rule = checkPasswordRule(body.next);
        if (rule) return json({ error: rule }, 400);
        const next = { password: await hashPassword(body.next), changedAt: Date.now() };
        await saveAdmin(next);
        return json({ ok: true }, 200, { 'Set-Cookie': await startAdminSession(req, next) });
    }

    return json({ error: 'not found' }, 404);
}

export default async (req) => {
    const action = new URL(req.url).pathname.split('/').pop();
    try {
        return await handle(req, action);
    } catch (e) {
        console.error(e);
        return json({ error: 'サーバーでエラーが起きました。' }, 500);
    }
};

export const config = {
    path: ['/api/admin/status', '/api/admin/setup', '/api/admin/login', '/api/admin/logout', '/api/admin/config',
        '/api/admin/test', '/api/admin/revoke', '/api/admin/password']
};
