/**
 * Discord ログインの共通処理 (ログイン状態の Cookie と、設定の読み込み)
 *
 * Netlify Functions (Node) と Edge Functions (Deno) の両方から使うので、
 * Web 標準の API (crypto.subtle / TextEncoder / btoa) だけで書いています。
 *
 * 必要な環境変数 (Netlify の管理画面で設定。コードには書かない):
 *   DISCORD_CLIENT_ID      Discord アプリの Client ID
 *   DISCORD_CLIENT_SECRET  Discord アプリの Client Secret
 *   SESSION_SECRET         ログイン状態の署名に使う、長いランダムな文字列
 *   DISCORD_GUILD_ID       指南書を見られる人がいる Discord サーバーのID
 *   DISCORD_ROLE_IDS       指南書を見られるロールのID (複数ならカンマ区切り。どれか1つを持っていればOK)
 *
 * 指南書を見られるのは「DISCORD_GUILD_ID のサーバーで、DISCORD_ROLE_IDS のロールを持つ人」だけ。
 * どちらかが未設定の間は、誰も見られない (安全側に倒す)。
 */

export const SESSION_COOKIE = 'ek_session';
export const STATE_COOKIE = 'ek_oauth';
export const SESSION_DAYS = 7;

export function env(name) {
    const v = globalThis.Netlify?.env?.get?.(name)
        ?? (typeof process !== 'undefined' ? process.env[name] : undefined);
    return typeof v === 'string' ? v.trim() : '';
}

export function idList(name) {
    return env(name).split(',').map(s => s.trim()).filter(Boolean);
}

// ---------- base64url ----------

function b64urlFromBytes(bytes) {
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function bytesFromB64url(s) {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
}

const enc = new TextEncoder();
const dec = new TextDecoder();

async function hmac(secret, data) {
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

// 文字列の比較で、一致するまでの時間から中身を推測されないようにする
function safeEqual(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}

// ---------- 署名付きトークン ----------

export async function sign(payload, secret) {
    const body = b64urlFromBytes(enc.encode(JSON.stringify(payload)));
    const sig = b64urlFromBytes(await hmac(secret, body));
    return `${body}.${sig}`;
}

// 正しく署名されていて期限内なら中身を返す。それ以外は null
export async function verify(token, secret) {
    if (!token || !secret || typeof token !== 'string') return null;
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expected = b64urlFromBytes(await hmac(secret, body));
    if (!safeEqual(sig, expected)) return null;
    try {
        const payload = JSON.parse(dec.decode(bytesFromB64url(body)));
        if (!payload || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
        return payload;
    } catch {
        return null;
    }
}

// ---------- Cookie ----------

export function readCookie(req, name) {
    const header = req.headers.get('cookie') || '';
    for (const part of header.split(';')) {
        const i = part.indexOf('=');
        if (i < 0) continue;
        if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
    }
    return null;
}

export function cookieHeader(name, value, { maxAge, secure = true } = {}) {
    const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
    if (secure) parts.push('Secure');
    if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
    return parts.join('; ');
}

// ログイン中のユーザー (なければ null)
export async function currentUser(req) {
    return verify(readCookie(req, SESSION_COOKIE), env('SESSION_SECRET'));
}

// ログイン後に戻る先として安全なパスか (外部サイトへ飛ばされないように)
export function safeNext(next) {
    if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/';
    return next;
}
