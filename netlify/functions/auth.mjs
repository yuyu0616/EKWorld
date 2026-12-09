/**
 * Discord ログイン (Netlify Functions)
 *
 *   GET /api/auth/login?next=/igl.html  → Discord のログイン画面へ
 *   GET /api/auth/callback              → Discord から戻ってきたところ。ロールを確認してログイン状態を保存
 *   GET /api/auth/logout                → ログアウト
 *   GET /api/auth/me                    → ログイン中のユーザー ({ user } / 401)
 *
 * 指南書を見られるのは「設定したサーバーで、設定したロールのどれかを持つ人」だけ。
 * 設定は管理者画面 (admin.html) から変更する (netlify/lib/config.mjs)。
 */
import {
    SESSION_COOKIE, STATE_COOKIE, SESSION_DAYS,
    sign, verify, readCookie, cookieHeader, safeNext, randomToken, redirectUri
} from '../lib/session.mjs';
import { loadDiscordConfig, missingSettings, sessionSecret } from '../lib/config.mjs';

const DISCORD_API = 'https://discord.com/api/v10';

function redirect(location, cookies = []) {
    const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
    cookies.forEach(c => headers.append('Set-Cookie', c));
    return new Response(null, { status: 302, headers });
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ログインできなかったときの画面
function messagePage(title, message, { retry = false, status = 403, headers = {} } = {}) {
    const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} - ゆるすと！</title><link rel="icon" type="image/png" href="/logo.png"><link rel="stylesheet" href="/style.css"></head>
<body><div id="app"><h1>${escapeHtml(title)}</h1>
<div class="pop-card" style="padding:32px;max-width:520px;width:100%;box-sizing:border-box;text-align:center">
<p style="margin-top:0">${escapeHtml(message)}</p>
<div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:20px">
${retry ? '<a class="btn" style="text-decoration:none;background-color:#5865F2" href="/api/auth/login?next=/igl.html&amp;prompt=1">別のアカウントでログイン</a>' : ''}
<a class="btn" style="text-decoration:none;background-color:#b3abc1" href="/">メニューへ</a>
</div></div></div></body></html>`;
    return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}

function notReady(cfg) {
    return messagePage('準備中です', `ログインの設定がまだ終わっていません（未設定: ${missingSettings(cfg).join('、')}）。サイトの管理者に連絡してください。`, { status: 503 });
}

async function discordGet(path, token) {
    return fetch(`${DISCORD_API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
}

// 設定したサーバーのメンバーで、設定したロールのどれかを持っているか
async function checkAccess(cfg, token) {
    const res = await discordGet(`/users/@me/guilds/${encodeURIComponent(cfg.guildId)}/member`, token);
    if (!res.ok) return { ok: false, reason: 'not_member' };
    const member = await res.json();
    if (!(member.roles || []).some(r => cfg.roleIds.includes(r))) return { ok: false, reason: 'no_role' };
    return { ok: true, nick: member.nick || null };
}

async function login(req) {
    const cfg = await loadDiscordConfig();
    if (missingSettings(cfg).length) return notReady(cfg);
    const url = new URL(req.url);
    const next = safeNext(url.searchParams.get('next') || '/igl.html');
    const state = randomToken(24);
    const params = new URLSearchParams({
        client_id: cfg.clientId,
        response_type: 'code',
        redirect_uri: redirectUri(req),
        scope: 'identify guilds.members.read',
        state
    });
    // 「別のアカウントでログイン」のときは、Discord の確認画面を必ず出す
    if (url.searchParams.get('prompt')) params.set('prompt', 'consent');
    const stateToken = await sign({ state, next, exp: Date.now() + 10 * 60 * 1000 }, await sessionSecret());
    return redirect(`https://discord.com/oauth2/authorize?${params}`, [
        cookieHeader(STATE_COOKIE, stateToken, { maxAge: 600, secure: url.protocol === 'https:' })
    ]);
}

async function callback(req) {
    const url = new URL(req.url);
    const secure = url.protocol === 'https:';
    const clearState = cookieHeader(STATE_COOKIE, '', { maxAge: 0, secure });
    const cfg = await loadDiscordConfig();
    if (missingSettings(cfg).length) return notReady(cfg);
    const secret = await sessionSecret();

    if (url.searchParams.get('error')) {
        return messagePage('ログインできませんでした', 'Discord でのログインがキャンセルされました。', { retry: true, status: 401 });
    }
    // ログインを始めたブラウザと同じか確認する (なりすまし対策)
    const saved = await verify(readCookie(req, STATE_COOKIE), secret);
    const code = url.searchParams.get('code');
    if (!saved || !code || saved.state !== url.searchParams.get('state')) {
        return messagePage('ログインできませんでした', 'ログインの有効期限が切れたか、正しくない手順でアクセスされました。もう一度お試しください。', { retry: true, status: 400 });
    }

    // 受け取ったコードを、Discord のアクセストークンに交換する
    const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri(req)
        })
    });
    if (!tokenRes.ok) {
        console.error('Discord token error', tokenRes.status, await tokenRes.text());
        return messagePage('ログインできませんでした', 'Discord との通信に失敗しました。管理者画面の Client ID・Client Secret・リダイレクトURL の設定を確認してください。', { retry: true, status: 502 });
    }
    const { access_token: token } = await tokenRes.json();

    const userRes = await discordGet('/users/@me', token);
    if (!userRes.ok) return messagePage('ログインできませんでした', 'Discord のユーザー情報を取得できませんでした。', { retry: true, status: 502 });
    const user = await userRes.json();

    const access = await checkAccess(cfg, token);
    if (!access.ok) {
        const why = access.reason === 'no_role'
            ? 'このページを見るためのロールがありません。'
            : 'このページは、指定された Discord サーバーで決められたロールを持つ人だけが見られます。';
        return messagePage('見る権限がありません', `${why}（ログイン中: ${user.global_name || user.username}）`, {
            retry: true, headers: { 'Set-Cookie': clearState }
        });
    }

    const session = await sign({
        id: user.id,
        name: access.nick || user.global_name || user.username,
        avatar: user.avatar || null,
        v: cfg.version,
        exp: Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000
    }, secret);
    return redirect(saved.next, [
        clearState,
        cookieHeader(SESSION_COOKIE, session, { maxAge: SESSION_DAYS * 24 * 60 * 60, secure })
    ]);
}

function logout(req) {
    const secure = new URL(req.url).protocol === 'https:';
    return redirect('/', [cookieHeader(SESSION_COOKIE, '', { maxAge: 0, secure })]);
}

// ログイン中のユーザー。管理者画面で設定を保存したあとの古いログインは無効にする
async function me(req) {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    const user = await verify(readCookie(req, SESSION_COOKIE), await sessionSecret());
    const cfg = user ? await loadDiscordConfig() : null;
    if (!user || (user.v || 0) !== cfg.version || missingSettings(cfg).length) {
        return new Response(JSON.stringify({ user: null }), { status: 401, headers });
    }
    return new Response(JSON.stringify({ user: { id: user.id, name: user.name, avatar: user.avatar } }), { headers });
}

export default async (req) => {
    const path = new URL(req.url).pathname;
    if (path.endsWith('/login')) return login(req);
    if (path.endsWith('/callback')) return callback(req);
    if (path.endsWith('/logout')) return logout(req);
    if (path.endsWith('/me')) return me(req);
    return new Response('Not found', { status: 404 });
};

export const config = { path: ['/api/auth/login', '/api/auth/callback', '/api/auth/logout', '/api/auth/me'] };
