# microcms-oauth-mcp

Gemini Web App（カスタムMCP）から複数の microCMS テナントを安全に閲覧・下書き編集するための Cloudflare Workers リモート MCP サーバーです。

認証は **Cloudflare Access（Managed OAuth）** に委譲し、Worker 側でも `Cf-Access-Jwt-Assertion` の JWT 検証（RS256 / JWKS / `aud` / `iss` / `exp`）とテナント単位のアクセス制御を行う二層防御構成になっています。

## 構成

- `src/config/tenants.ts`: 環境変数 `MICROCMS_TENANTS_JSON` / `MICROCMS_API_KEYS_JSON` の `zod` バリデーションと権限解決
- `src/auth/access.ts`: Hono 公式 `hono/jwt`（`verifyWithJwks`）による Cloudflare Access JWT 検証ミドルウェア
- `src/microcms/client.ts`: `microcms-js-sdk` ベースのコンテンツAPI操作 ＋ マネジメントAPI（スキーマ・ステータス取得）
- `src/mcp/server.ts`: `@modelcontextprotocol/sdk`（`McpServer` + `zod`）による MCP ツール登録と監査ログ
- `src/index.ts`: Hono + `WebStandardStreamableHTTPServerTransport` エントリポイント（`/mcp`, `/health`）

## セットアップ手順

このリポジトリはパブリック公開を前提としており、Cloudflare Access の情報・テナント定義・APIキーはすべて **環境変数 / Cloudflare Secrets（ローカルは `.dev.vars`）** で注入します。ソースコードや `cloudflare.config.ts` に実値を直書きしません。

### 1. ローカル開発用 `.dev.vars` を作成する

`.dev.vars.example` を `.dev.vars` にコピーし、`MICROCMS_TENANTS_JSON` と `MICROCMS_API_KEYS_JSON` などを設定します。

```bash
pnpm install
cp .dev.vars.example .dev.vars
pnpm run typecheck
pnpm run build
```

### 2. Cloudflare へデプロイ＆Secrets 登録

1. `pnpm run deploy` で Workers にデプロイします。
2. Cloudflare 側（ダッシュボードまたは `cf` CLI）で以下の Secrets を登録します：
   - `ACCESS_TEAM_DOMAIN`: `<your-team>.cloudflareaccess.com`
   - `ACCESS_AUD`: Cloudflare Access アプリの Audience (AUD) タグ
   - `ALLOWED_EMAILS`: 許可するメールアドレス（カンマ区切り・任意）
   - `MICROCMS_TENANTS_JSON`: テナント・許可エンドポイント定義の JSON 配列（`.dev.vars.example` 参照）
   - `MICROCMS_API_KEYS_JSON`: `{"<tenant-id>":"<X-MICROCMS-API-KEY>"}` の JSON オブジェクト

### 3. Cloudflare Access（Managed OAuth）を設定する

Cloudflare Zero Trust → **Access controls → Applications** で Self-hosted アプリケーションを作成し、対象ホスト名（例: `microcms-mcp.example.com`）を保護します。

1. **Policies**: Allow ポリシーに利用を許可する Google アカウントのプライマリメールアドレスを登録。
2. **Advanced settings → OAuth**:
   - **Managed OAuth** をオン
   - **Dynamic Client Registration (DCR)** をオン
   - **Allowed redirect URIs** に以下の6つをすべて登録：
     - `https://oauth-redirect.googleusercontent.com/r/*`
     - `https://oauth-redirect-sandbox.googleusercontent.com/r/*`
     - `https://oauth-redirect-test.googleusercontent.com/r/*`
     - `https://oauth-redirect.googleusercontent.com/a/*`
     - `https://oauth-redirect-sandbox.googleusercontent.com/a/*`
     - `https://oauth-redirect-test.googleusercontent.com/a/*`
3. 作成したアプリケーションの **Application Audience (AUD) Tag** を Secret `ACCESS_AUD` に登録します。

### 4. Gemini Web App に登録する

1. Gemini Web App →「カスタマイズ」→「連携サービス」→「＋ カスタム」を開く。
2. URL に `https://<your-domain>/mcp` を入力（Client ID / Secret は空欄のまま）。
3. Cloudflare Access のログイン画面で認証を完了する。
4. 登録後、書き込み系ツール（`create_content` / `update_content`）の実行確認設定をオンにしておくことを推奨します。
