# Authentication runbook

The MCP server accepts Cognito access tokens from the OneBlink LCS user pool. The pool is not managed by this repository. Complete the manual steps below, then deploy.

## How it works

1. A client calls `POST /mcp` without a token. The server answers `401` with a `WWW-Authenticate` header that points to its protected resource metadata.
2. The client reads `/.well-known/oauth-protected-resource`, finds the Cognito issuer, and runs the authorization code flow with PKCE against the pool's sign-in domain.
3. The client calls `/mcp` with the access token. The server checks the signature, issuer, expiry, `token_use=access`, the app client allow-list and the required scopes.

Clients must be pre-registered. The pool does not advertise `registration_endpoint` or `client_id_metadata_document_supported`, so clients that depend on dynamic registration cannot connect.

## 1. Create the app client (manual, in the LCS pool)

Create the client in the test pool only. Use these settings:

| Setting                | Value                                                              |
| ---------------------- | ------------------------------------------------------------------ |
| Client type            | Public client, no client secret                                    |
| Grant type             | Authorization code only. Turn off implicit and client credentials. |
| PKCE                   | Required by the clients. Cognito accepts `S256` only.              |
| Scopes                 | `openid`, `email`, `profile`                                       |
| Identity providers     | The same providers LCS users already use                           |
| Callback URLs          | Exact URLs for each MCP client you test (see below)                |
| Access token lifetime  | The shortest practical value (for example 5 to 15 minutes)         |
| Refresh token rotation | On, with a short grace period                                      |
| Refresh token lifetime | As short as is workable for the test                               |
| Attribute permissions  | Read only the attributes needed. Grant no write access.            |

Callback URLs:

- Local clients usually use a loopback address such as `http://localhost/callback` or `http://127.0.0.1/callback`. Cognito accepts any port at runtime for loopback hosts.
- Hosted clients use a fixed HTTPS URL. Take it from that client's documentation.
- Do not use wildcards. Add only clients you are testing.

Record the app client ID. It is not a secret.

## 2. Configure and deploy

Set the client ID in `cdk.json` under `context.allowedClientIds` (comma-separated for more than one), or pass it on the command line:

```sh
npx cdk deploy -c allowedClientIds=<app-client-id>
```

Other settings:

| Context key        | Purpose                                                       | Default                                           |
| ------------------ | ------------------------------------------------------------- | ------------------------------------------------- |
| `userPoolId`       | The LCS user pool                                             | Set in `cdk.json`                                 |
| `allowedClientIds` | App clients whose tokens are accepted                         | None. The server rejects every request until set. |
| `scopes`           | Scopes a token must carry. Also advertised to clients.        | `openid`                                          |
| `allowedOrigins`   | Browser origins allowed to call the server. Others get `403`. | None                                              |

The stack outputs `McpServerUrl`. Give that URL to the MCP client.

## 3. Check it works

1. `curl -i <McpServerUrl>` returns `401` with a `WWW-Authenticate` header containing `resource_metadata` and `scope`.
2. `curl <FunctionUrl>.well-known/oauth-protected-resource/mcp` returns JSON that lists the Cognito issuer.
3. Add the server to an MCP client, sign in as an LCS user, and call the `whoami` tool. It returns `sub`, `username`, `client_id` and `scope` only.
4. In CloudWatch Logs, confirm each request has one JSON line and that no line contains a token.

## 4. Test checklist

Record the result of each item in [auth-findings.md](auth-findings.md).

- [ ] Sign-in works from at least two different MCP clients using the static client ID.
- [ ] A token for another app client in the pool is rejected with `401`.
- [ ] An ID token is rejected with `401`.
- [ ] An expired token is rejected with `401`.
- [ ] A client that needs dynamic registration fails in a way the user can understand.
- [ ] The `resource` parameter test described in the findings document.

## Cleanup

Delete the app client when the test is finished. Remove its ID from `allowedClientIds` and redeploy, or run `npx cdk destroy`. The log group is retained on destroy.
