/**
 * サイトの設定 (管理者画面で保存する値) の読み書き
 *
 * 保存先は Netlify Blobs の "site-config"。Netlify の環境変数は不要です。
 * (環境変数 DISCORD_CLIENT_ID などが設定されていれば、管理者画面で未入力の項目の代わりに使います)
 *
 *   discord : { clientId, clientSecret, guildId, roleIds: [], version }
 *             version は保存のたびに 1 増え、古い版でログインした人はログインし直しになる
 *   secret  : ログイン状態の署名に使う鍵 (初回に自動で作る)
 *   admin   : 管理者パスワードのハッシュ
 */
import { openStore, atomicUpdate } from './store.mjs';
import { env, idList, randomToken } from './session.mjs';

const store = () => openStore('site-config');

export async function loadDiscordConfig() {
    const saved = (await store().get('discord', { type: 'json' })) || {};
    const pick = (key, envName) => (saved[key] ? { value: saved[key], source: 'admin' }
        : env(envName) ? { value: env(envName), source: 'env' } : { value: '', source: 'none' });
    const clientId = pick('clientId', 'DISCORD_CLIENT_ID');
    const clientSecret = pick('clientSecret', 'DISCORD_CLIENT_SECRET');
    const guildId = pick('guildId', 'DISCORD_GUILD_ID');
    const savedRoles = Array.isArray(saved.roleIds) ? saved.roleIds : [];
    const envRoles = idList('DISCORD_ROLE_IDS');
    const roleIds = savedRoles.length ? { value: savedRoles, source: 'admin' }
        : envRoles.length ? { value: envRoles, source: 'env' } : { value: [], source: 'none' };
    return {
        clientId: clientId.value,
        clientSecret: clientSecret.value,
        guildId: guildId.value,
        roleIds: roleIds.value,
        version: Number(saved.version) || 0,
        sources: { clientId: clientId.source, clientSecret: clientSecret.source, guildId: guildId.source, roleIds: roleIds.source }
    };
}

// 指南書のログインに足りない設定 (日本語の項目名で返す)
export function missingSettings(cfg) {
    const missing = [];
    if (!cfg.clientId) missing.push('Client ID');
    if (!cfg.clientSecret) missing.push('Client Secret');
    if (!cfg.guildId) missing.push('サーバーID');
    if (!cfg.roleIds.length) missing.push('ロールID');
    return missing;
}

// 設定を保存する (指定した項目だけ変える)。保存すると全員ログインし直し
export async function saveDiscordConfig(patch) {
    const { data } = await atomicUpdate(store(), 'discord', current => {
        const next = { ...(current || {}) };
        for (const key of ['clientId', 'clientSecret', 'guildId', 'roleIds']) {
            if (patch[key] !== undefined) next[key] = patch[key];
        }
        next.version = (Number(next.version) || 0) + 1;
        next.updatedAt = Date.now();
        return next;
    });
    return data;
}

// 全員をログアウトさせる (版だけ進める)
export async function bumpVersion() {
    return saveDiscordConfig({});
}

// ログイン状態の署名に使う鍵。環境変数 SESSION_SECRET があればそれを、なければ自動で作って保存する
export async function sessionSecret() {
    if (env('SESSION_SECRET')) return env('SESSION_SECRET');
    const { data } = await atomicUpdate(store(), 'secret', current => (current && current.key ? current : { key: randomToken(48) }));
    return data.key;
}

export async function loadAdmin() {
    return (await store().get('admin', { type: 'json' })) || null;
}

export async function saveAdmin(admin) {
    await store().setJSON('admin', admin);
}

// 管理者ログインの失敗回数 (総当たり対策)
export async function loadLock() {
    return (await store().get('admin-lock', { type: 'json' })) || { fails: 0, until: 0 };
}

export async function saveLock(lock) {
    await store().setJSON('admin-lock', lock);
}
