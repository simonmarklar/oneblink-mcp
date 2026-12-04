# oneblink-mcp

An MCP server for the OneBlink LCS (`console.test.oneblink.io`), built on the `@oneblink/sdk` npm module and deployed with AWS CDK into the account that hosts the LCS.

The server is a proof of concept. It currently authenticates callers with OAuth and exposes one diagnostic tool, `whoami`. OneBlink tools are not implemented yet.

## Layout

| Path    | Contents                                                      |
| ------- | ------------------------------------------------------------- |
| `src/`  | Lambda code: routing, token validation, MCP endpoint, logging |
| `lib/`  | CDK stack (Lambda, Function URL, log group)                   |
| `bin/`  | CDK app entry point and context handling                      |
| `test/` | Vitest unit tests and CDK assertion tests                     |
| `docs/` | Authentication runbook and findings                           |

## Authentication

The server is an OAuth resource server for the OneBlink LCS Cognito user pool. It publishes protected resource metadata, answers unauthenticated calls with a `401` challenge, and validates Cognito access tokens in the Lambda. The pool is not changed by this repository. Create the app client by hand, then set `allowedClientIds` before deploying. See [docs/auth-runbook.md](docs/auth-runbook.md) and record results in [docs/auth-findings.md](docs/auth-findings.md).

## Prerequisites

- Node.js, using the version in `.nvmrc` (for example `nvm use`).
- AWS credentials for the target account.
- A one-time `npx cdk bootstrap` per account and region before the first deploy.

## Commands

| Command                | Purpose                                             |
| ---------------------- | --------------------------------------------------- |
| `npm ci`               | Install dependencies                                |
| `npm run build`        | Type-check                                          |
| `npm test`             | Run Vitest tests, including CDK assertion tests     |
| `npm run lint`         | Run ESLint                                          |
| `npm run format`       | Format with Prettier                                |
| `npm run format:check` | Check formatting                                    |
| `npm run synth`        | Synthesize the CloudFormation template              |
| `npm run deploy`       | Deploy the stack                                    |
| `npm run verify`       | Build, lint, format check, test and synth in one go |

The target account and region come from `CDK_DEFAULT_ACCOUNT` and `CDK_DEFAULT_REGION`, which the CDK CLI sets from your active AWS credentials.

## Run locally and connect Kiro

The local server (`src/local.ts`) listens on `127.0.0.1` only and skips Cognito. It accepts one shared secret, `LOCAL_MCP_TOKEN` (at least 16 characters), as the bearer token. It is for development only and is not part of the deployed stack.

1. Set a secret and start the server. `PORT` defaults to `3000`.
   ```powershell
   $env:LOCAL_MCP_TOKEN = '<random string, 16+ characters>'
   npm run local
   ```
2. Start Kiro from a terminal that has the same `LOCAL_MCP_TOKEN` set. `.kiro/settings/mcp.json` points the `oneblink-local` server at `http://127.0.0.1:3000/mcp` and sends the token in the `Authorization` header. If you change `PORT`, edit the URL there.
3. Open the MCP Servers panel in Kiro and check that `oneblink-local` is connected, then call the `whoami` tool.
