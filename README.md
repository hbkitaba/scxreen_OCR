# Screen OCR（iPad・PC対応 ハイブリッド文字起こしPWA）

画面の一部・画像の一部を指定して文字起こしできる、ビルド不要の軽量PWAです。

## 主な特徴

- **ハイブリッドOCR**：
  - **ブラウザ内OCR（Tesseract.js）**：APIキー不要・無料・端末内処理（初回読み込み後はオフラインでも動作）。
  - **Gemini API（高精度モード）**：設定画面から Google AI Studio の無料APIキーを入力すると、日英混在・崩れたレイアウト・細かい文字を高精度に文字起こし。
- **PC / iPad 両対応の範囲指定エディタ**：
  - **PC（Chrome / Edge / Safari 等）**：「画面キャプチャ」ボタン（`getDisplayMedia`）で画面・ウィンドウを直接キャプチャして範囲切り抜き。
  - **iPad（iPadOS Safari）**：クリップボード貼り付け・写真/スクショ選択・カメラ撮影・Split View からのドラッグ＆ドロップに対応。指・Apple Pencilでドラッグして範囲指定（2本指でピンチ拡大・移動）可能。
- **PWA対応**：iPad Safari の「共有」→「ホーム画面に追加」でアプリのように全画面起動できます。

## 起動・公開方法

PWA（Service Worker・クリップボードAPI・画面キャプチャ）は `http://localhost` または `https://` 環境で動作します（`file://` では制限されます）。

### ローカルで動作確認する場合

```bash
# Node.js がある場合
npx serve .

# Python がある場合
python -m http.server 8080
```

ブラウザで `http://localhost:8080` を開いてください。

### iPadから使う場合（推奨）

GitHub Pages / Cloudflare Pages / Netlify / Vercel などの静的ホスティングへこのフォルダ一式をそのまま配置すると HTTPS URL が発行され、iPad Safari からアクセス・ホーム画面への追加ができるようになります。

## ファイル構成

- `index.html` — アプリ本体・設定/履歴モーダル
- `styles.css` — レスポンシブUI（ライト/ダーク自動対応・iPad Safe Area対応）
- `app.js` — 画像入力（画面キャプチャ・貼り付け・ファイル・カメラ・D&D）・設定/履歴管理
- `cropper.js` — 高解像度Canvas範囲指定エディタ（タッチ/Apple Pencil/マウス対応）
- `ocr.js` — Tesseract.js ＋ Gemini API ハイブリッドOCRエンジン
- `sw.js` — オフライン＆PWA用 Service Worker
- `manifest.webmanifest` / `icons/` — PWAマニフェストとアイコン
