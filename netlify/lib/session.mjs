/**
 * ログインの共通処理 (署名付き Cookie・パスワードのハッシュ)
 *
 * Web 標準の API (crypto.subtle / TextEncoder / btoa) だけで書いています。
 * Discord の設定そのものは netlify/lib/config.mjs (管理者画面で保存した値) から読みます。
 */

export const SESSION_COOKIE = 'ek_session';   // 指南書を見られる Discord ユーザー
export const STATE_COOKIE = 'ek_oauth';       // Discord ログイン途中の確認用
export const ADMIN_COOKIE = 'ek_admin';       // 管理者画面
export const SESSION_DAYS = 7;
export const ADMIN_HOURS = 12;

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

export function cookieHeader(name, value, { maxAge, secure = true, sameSite = 'Lax' } = {}) {
    const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', `SameSite=${sameSite}`];
    if (secure) parts.push('Secure');
    if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
    return parts.join('; ');
}

// ---------- パスワード ----------

const PBKDF2_ITERATIONS = 150000;

async function pbkdf2(password, salt, iterations) {
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
    return new Uint8Array(bits);
}

// パスワードはそのまま保存せず、元に戻せない形 (ハッシュ) にして保存する
export async function hashPassword(password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
    return { algo: 'pbkdf2-sha256', iterations: PBKDF2_ITERATIONS, salt: b64urlFromBytes(salt), hash: b64urlFromBytes(hash) };
}

export async function verifyPassword(password, stored) {
    if (!stored || !stored.salt || !stored.hash) return false;
    const hash = await pbkdf2(password, bytesFromB64url(stored.salt), stored.iterations || PBKDF2_ITERATIONS);
    return safeEqual(b64urlFromBytes(hash), stored.hash);
}

export async function sha256Hex(text) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
    return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

export function randomToken(bytes = 32) {
    return b64urlFromBytes(crypto.getRandomValues(new Uint8Array(bytes)));
}

// Discord に登録するリダイレクトURL (このサイトの /api/auth/callback)
export function redirectUri(req) {
    return `${new URL(req.url).origin}/api/auth/callback`;
}

// ログイン後に戻る先として安全なパスか (外部サイトへ飛ばされないように)
export function safeNext(next) {
    if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/';
    return next;
}
