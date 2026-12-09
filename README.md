# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type aware lint rules:

- Configure the top-level `parserOptions` property like this:

```js
export default tseslint.config({
  languageOptions: {
    // other options...
    parserOptions: {
      project: ['./tsconfig.node.json', './tsconfig.app.json'],
      tsconfigRootDir: import.meta.dirname,
    },
  },
})
```

- Replace `tseslint.configs.recommended` to `tseslint.configs.recommendedTypeChecked` or `tseslint.configs.strictTypeChecked`
- Optionally add `...tseslint.configs.stylisticTypeChecked`
- Install [eslint-plugin-react](https://github.com/jsx-eslint/eslint-plugin-react) and update the config:

```js
// eslint.config.js
import react from 'eslint-plugin-react'

export default tseslint.config({
  // Set the react version
  settings: { react: { version: '18.3' } },
  plugins: {
    // Add the react plugin
    react,
  },
  rules: {
    // other rules...
    // Enable its recommended rules
    ...react.configs.recommended.rules,
    ...react.configs['jsx-runtime'].rules,
  },
})
```

## IGL指南書（Discordログイン）の設定

`igl.html` は、指定した Discord サーバーで指定したロールを持つ人だけが見られます。
ほかのページはログインなしで誰でも見られます。

設定はサイトの **管理者画面（`/admin.html`、トップページの一番下の「管理者」）** から行います。
Netlify の環境変数を設定する必要はありません。

### はじめての設定

1. `/admin.html` を開き、サイトの持ち主に伝えられている「セットアップコード」と新しい管理者パスワードを入力する
   （パスワードを忘れたときも、セットアップコードで作り直せます）
2. [Discord Developer Portal](https://discord.com/developers/applications) でアプリを作り、「OAuth2」で Client ID と Client Secret を控える
3. 管理者画面に表示されるリダイレクトURL（`https://<サイトのドメイン>/api/auth/callback`）を、Discord アプリの「OAuth2 → Redirects」に追加する
4. 管理者画面で、サーバーID・ロールID・Client ID・Client Secret を入力して保存し、「Discord との接続を確認」を押す

サーバーIDやロールIDは、Discord の「設定 → 詳細設定 → 開発者モード」をオンにすると右クリックでコピーできます。
設定を保存すると、指南書にログイン中の人は全員ログインし直しになります。

### 仕組み

- `admin.html` / `netlify/functions/admin.mjs` … 管理者画面とその API（`/api/admin/*`）
- `netlify/functions/auth.mjs` … Discord ログイン（`/api/auth/login`, `/callback`, `/logout`, `/me`）
- `netlify/edge-functions/igl-guard.js` … `igl.html` を返す前にログインを確認する
- `netlify/lib/config.mjs` … 設定の保存先（Netlify Blobs の `site-config`）
- `netlify/lib/session.mjs` … 署名付き Cookie とパスワードのハッシュ

Netlify の環境変数（`DISCORD_CLIENT_ID` など）が設定されている場合は、管理者画面で未入力の項目の代わりに使われます。
