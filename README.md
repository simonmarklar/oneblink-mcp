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

## Running the probes

The probes check whether the OneBlink API accepts the Cognito tokens this server would forward (see [docs/probe-report.md](docs/probe-report.md)). The scripts are TypeScript run by `tsx`, so they behave the same in PowerShell, cmd and bash.

Prerequisites: `npm ci`, a Cognito app client for the Console/LCS with a loopback callback URL, and this server's own app client (listed in `allowedClientIds` in `cdk.json`). The AWS CLI is optional and only used to look up stack outputs.

1. `npm run probe:setup` discovers the user pool and client IDs from `cdk.json`, asks for the rest (Enter skips optional values) and writes `.env.probe`. Use `npm run probe:setup -- --yes` to accept existing values without prompts.
2. `npm run probe:all` logs in through your browser (Authorization Code with PKCE), runs probes 1 to 5, prints each result and updates the block between the `probe-results` markers in `docs/probe-report.md`.

Flags go after `--`:

| Flag              | Effect                                                             |
| ----------------- | ------------------------------------------------------------------ |
| `--probes 1,2,3`  | Run only these probes                                              |
| `--approve-write` | Also run Probe 6 (writes a throwaway `TEST-` form). See below      |
| `--no-report`     | Do not update `docs/probe-report.md`                               |
| `--no-open`       | Print the login URL without opening a browser                      |
| `--port 8123`     | Override the loopback port (default 8976 or `PROBE_REDIRECT_PORT`) |

The command is the same in every shell:

```
npm run probe:all -- --probes 1,4 --no-report
```

Where things are stored:

- `.env.probe` (git-ignored) holds identifiers only: API origin, pool ID, client IDs, environment, form and submission IDs. See `.env.probe.example` for every variable.
- Tokens exist only in memory during a run. They are never printed, logged or written to disk. Only non-secret claims (`token_use`, `client_id`, `aud`, `exp`) are shown to help diagnose a 401.
- Real environment variables override `.env.probe`. Setting `PROBE_ACCESS_TOKEN`, `PROBE_ID_TOKEN` or `PROBE_APP_ACCESS_TOKEN` skips the matching login. PowerShell: `$env:PROBE_ACCESS_TOKEN = '...'`. bash: `export PROBE_ACCESS_TOKEN=...`.
- If login fails in an interactive terminal, the script offers a hidden prompt to paste a token.

Callback URL requirement: the app client must have the exact loopback redirect URI registered, by default `http://localhost:8976/callback`. Change the port with `PROBE_REDIRECT_PORT` or `--port`. Cognito matches callback URLs exactly, so a random port would not match. Set `PROBE_REDIRECT_HOST` to `127.0.0.1` if that is the host you registered.

Probe 6 writes to the live API. It runs only with `--approve-write`, and only after the maintainer has explicitly approved it. Without the flag `probe:all` prints that it was skipped.

Troubleshooting:

- `redirect_mismatch`: the callback URL is not registered on the app client with this host and path.
- No `authorization_endpoint` in discovery: set `PROBE_COGNITO_DOMAIN` to the pool's hosted domain.
- A 401 from the API is a valid finding (the API rejected the token). Check the printed claims against what the API expects.
- `aws` not found: harmless. Stack outputs are optional.

## Run locally and connect Kiro

The local server (`src/local.ts`) listens on `127.0.0.1` only and skips Cognito. It accepts one shared secret, `LOCAL_MCP_TOKEN` (at least 16 characters), as the bearer token. It is for development only and is not part of the deployed stack.

1. Set a secret and start the server. `PORT` defaults to `3000`.
   ```powershell
   $env:LOCAL_MCP_TOKEN = '<random string, 16+ characters>'
   npm run local
   ```
2. Start Kiro from a terminal that has the same `LOCAL_MCP_TOKEN` set. `.kiro/settings/mcp.json` points the `oneblink-local` server at `http://127.0.0.1:3000/mcp` and sends the token in the `Authorization` header. If you change `PORT`, edit the URL there.
3. Open the MCP Servers panel in Kiro and check that `oneblink-local` is connected, then call the `whoami` tool.
