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

### Discord 側

1. [Discord Developer Portal](https://discord.com/developers/applications) でアプリを作る
2. 「OAuth2」で Client ID と Client Secret を控える
3. 「OAuth2 → Redirects」に `https://<サイトのドメイン>/api/auth/callback` を追加する

### Netlify の環境変数

| 名前 | 中身 |
|---|---|
| `DISCORD_CLIENT_ID` | Discord アプリの Client ID |
| `DISCORD_CLIENT_SECRET` | Discord アプリの Client Secret |
| `SESSION_SECRET` | ログイン状態の署名に使う、長いランダムな文字列 |
| `DISCORD_GUILD_ID` | 指南書を見せたいサーバーのID |
| `DISCORD_ROLE_IDS` | 指南書を見られるロールのID（複数ならカンマ区切り） |

どれかが未設定の間は、誰も指南書を見られません。
サーバーIDやロールIDは、Discord の「設定 → 詳細設定 → 開発者モード」をオンにすると右クリックでコピーできます。

### 仕組み

- `netlify/functions/auth.mjs` … Discord ログイン（`/api/auth/login`, `/callback`, `/logout`, `/me`）
- `netlify/edge-functions/igl-guard.js` … `igl.html` を返す前にログインを確認する
- `netlify/lib/session.mjs` … ログイン状態の Cookie（署名付き）と設定の読み込み
