/**
 * IGL指南書 (igl.html) を、ログインした Discord メンバーだけに見せる (Netlify Edge Functions)
 *
 * ページのファイルを返す前に動き、ログイン済みの印 (署名付き Cookie) がなければ
 * ページを返さずに Discord ログインへ回します。
 * JavaScript で隠すのと違い、URL を直接開いても中身は読めません。
 */

// ログイン中か (ロールの条件を満たしてログインした人か) を、ログイン用の関数に確かめる
async function isLoggedIn(req, origin) {
    const cookie = req.headers.get('cookie');
    if (!cookie || !cookie.includes('ek_session=')) return false;
    try {
        const res = await fetch(`${origin}/api/auth/me`, { headers: { cookie } });
        return res.ok;
    } catch {
        return false;
    }
}

// /igl, /igl.html, /IGL.html などの書き方の違いもまとめて守る
const PROTECTED = /^\/igl(\.html?)?\/?$/i;

function isProtected(pathname) {
    let path = pathname;
    // %69gl.html のような書き方も、元に戻してから判定する
    try { path = decodeURIComponent(pathname); } catch { /* 壊れた書き方はそのまま */ }
    return PROTECTED.test(path) || PROTECTED.test(pathname);
}

export default async (req, context) => {
    const url = new URL(req.url);
    if (!isProtected(url.pathname)) return context.next();

    if (!(await isLoggedIn(req, url.origin))) {
        return Response.redirect(`${url.origin}/api/auth/login?next=${encodeURIComponent('/igl.html')}`, 302);
    }
    const res = await context.next();
    // ブラウザや途中のキャッシュに残さない (別の人に表示されないように)
    const headers = new Headers(res.headers);
    headers.set('Cache-Control', 'private, no-store');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
};

export const config = {
    // 通常の書き方に加えて、% を含む URL (書き方を変えたアクセス) でも動かす
    pattern: ['^/[iI][gG][lL](\\.[hH][tT][mM][lL]?)?/?$', '^/[^?]*%']
};
