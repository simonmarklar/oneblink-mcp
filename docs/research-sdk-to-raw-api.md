# Replacing `@oneblink/sdk` with raw API calls using the caller's Cognito token

Source: the `oneblink/sdk-node-js` repository (read from a shallow clone of the default branch) and the `@oneblink/storage` package it depends on. Endpoint behaviour recorded in the OneBlink plugin skill (`api.md`) is cited as "skill". Nothing here was called against a live API. Items marked **Unverified** need the probes in the last section before any tool is built.

## 1. How the SDK authenticates

All SDK classes extend one base class, `OneBlinkAPI` (`src/lib/one-blink-api.ts`). Every call goes through its `request()` method, which does `fetch(origin + path)` with these headers:

- `Authorization: Bearer <jwt>`
- `Accept` and `Content-Type: application/json`
- `User-Agent`

The JWT comes from `generateBearerToken()` (`src/lib/generate-jwt.ts`). It is not a Cognito token. The SDK signs it locally with HS256 using the developer key's secret:

| Claim             | Value                                                     |
| ----------------- | --------------------------------------------------------- |
| `iss`             | the developer key's access key                            |
| `sub`             | optional username (used for Jobs and form URLs)           |
| `oneblink:access` | optional scoped grant (used for pre-authorised form URLs) |
| `exp`             | 5 minutes (8 hours for form URLs)                         |

So the SDK is a thin typed wrapper over REST. Removing the keys means replacing one function (`generateBearerToken`) with "use the caller's Cognito token". There is no request signing, no SigV4 and no other auth layer in the SDK itself.

Hosts are fixed in `src/lib/tenant-configuration.ts` and chosen by `ONEBLINK_SDK_ENVIRONMENT=test`:

| Tenant                    | Test API origin                   | Production API origin        |
| ------------------------- | --------------------------------- | ---------------------------- |
| OneBlink (ap-southeast-2) | `https://auth-api.test.blinkm.io` | `https://auth-api.blinkm.io` |

The same file lists the Cognito issuer for each tenant. The test issuer is the user pool whose ID appears in that file under `ONEBLINK.test.jwtIssuer`. Confirm it matches this server's `USER_POOL_ID` before relying on it (**Unverified**).

## 2. Endpoint map for the planned tools

Paths below are taken from the SDK source. "Skill" marks paths the plugin documents from Console use.

### Tier 1: reads

| Tool                          | Method and path                                               | Parameters                                                                                                                   | Notes                                                                                         |
| ----------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `search_forms`                | `GET /v2/forms`                                               | `formsAppEnvironmentId`, `formsAppId`, `name`, `isAuthenticated`, `limit`, `offset`                                          | Result `{forms, meta}`. The SDK defaults `limit` to 200.                                      |
| `get_form`                    | `GET /v2/forms/{formId}?injectForms=false`                    | `injectForms`                                                                                                                | The skill's Console calls use `GET /forms/{id}`. The SDK uses `/v2`.                          |
| `search_submissions`          | `GET /form-submission-meta`                                   | `formId` (required), `externalId`, `submissionDateFrom`, `submissionDateTo`, `isValid`, `submissionTitle`, `limit`, `offset` | Result `{formSubmissionMeta, meta}`. No total count. Page with `meta.nextOffset`.             |
| `get_submission_meta`         | `GET /form-submission-meta/{submissionId}`                    |                                                                                                                              |                                                                                               |
| `get_submission_data`         | `GET /storage/forms/{formId}/submissions/{submissionId}`      | optional `versionId`, optional `asSubmitted=true`                                                                            | See section 3. Returns JSON. A 403 means "not available", and the SDK maps it to `undefined`. |
| `get_forms_app`               | `GET /forms-apps/{id}`                                        |                                                                                                                              |                                                                                               |
| `search_environments`         | `GET /forms-app-environments`                                 | `organisationId`, `limit`, `offset`                                                                                          |                                                                                               |
| `search_form_element_lists`   | `GET /form-element-options/dynamic`                           | `organisationId` (required), `limit`, `offset`                                                                               | Response key is `formElementDynamicOptionSets`. The SDK renames it to `formElementLists`.     |
| `search_form_element_lookups` | `GET /form-element-lookups`, `GET /form-element-lookups/{id}` | `limit`, `offset`, `organisationId`                                                                                          |                                                                                               |
| `search_email_templates`      | `GET /email-templates`, `GET /email-templates/{id}`           | `workspaceId`                                                                                                                |                                                                                               |
| `search_jobs`                 | `GET /jobs`                                                   | `username`, `formId`, `externalId`, `isSubmitted`, `limit`, `offset`                                                         | Result `{jobs}`.                                                                              |
| `search_approvals`            | `GET /forms-apps/{formsAppId}/approvals`                      | `limit` (max 50, required), `offset` (required), `statuses[]`, date filters, `formApprovalFlowInstanceId`                    |                                                                                               |
| `get_approval`                | `GET /form-submission-approvals/{id}`                         |                                                                                                                              |                                                                                               |
| `get_approval_flow_instance`  | `GET /form-approval-flow-instances/{id}`                      |                                                                                                                              |                                                                                               |
| `list_organisations`          | `GET /organisations`                                          |                                                                                                                              | Result `{organisations}`. Useful for scoping every other call.                                |

Skill-only read paths with no SDK method: `/form-versions?formId=`, `/integrations?organisationId=`, `/form-definitions/{id}`, `/roles`, `/keys`, `/organisations/{id}`. `/integrations` and `/apis` return credential values, so any tool must project names, types and IDs only.

### Tier 3: writes

| Tool                                     | Method and path                                                                | Notes                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `create_form`                            | `POST /forms`                                                                  | Body is a full form. The SDK validates it with a Joi schema first (`src/lib/forms-schema/`).       |
| `update_form`                            | `PUT /forms/{id}` (add `?overrideLock=true` only when explicitly requested)    | Full object. Needs a prior `GET` for the snapshot.                                                 |
| `copy_form_to_environment`               | `POST /forms` (after local transformation)                                     | `migrateForm` uses a separate migration endpoint (`Forms.ts` line ~1135), not inspected in detail. |
| `create_form_element_list`, `update_...` | `POST /form-element-options/dynamic`, `PUT /form-element-options/dynamic/{id}` | Needs `workspaceIds`.                                                                              |
| `create_job`                             | `POST /jobs`                                                                   | Without prefill this is a single call. See section 4 for prefill.                                  |

Delete endpoints exist (`DELETE /forms/{id}`, `/jobs/{id}`, and so on). The plan is not to expose them.

## 3. Submission data and the `/storage` path

The SDK does not call a normal REST path for submission data. It uses `@oneblink/storage`, which builds an AWS S3 client whose endpoint is the API origin with `/storage` appended, and whose signer is replaced by `Authorization: Bearer <token>`. In effect, `getSubmissionData` is:

```
GET {apiOrigin}/storage/forms/{formId}/submissions/{submissionId}
Authorization: Bearer <token>
```

with `versionId` or `asSubmitted=true` added as query parameters, and `Cache-Control: no-store` when no version is given. The skill records the same path as working with the Console's token (`api.md`, "Submissions"). A plain `fetch` should therefore be enough, and the AWS SDK dependency can be dropped. The response may arrive through an edge function, so read the body as JSON and treat 403 as "no data". **Unverified** with a non-Console client token.

## 4. What does not transfer

| SDK feature                                         | Why it needs a key                                                                                       | Alternative                                                                                              |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `generateFormUrl`, `generateSubmissionDataUrl`      | Signs a new HS256 JWT locally with the key secret and `oneblink:access` grants.                          | Drop. A Cognito token cannot mint a scoped form link.                                                    |
| `createJob` with `preFillData`                      | Uploads prefill JSON through the storage upload protocol first (`OneBlinkUploader`), then posts the job. | Defer. Ship `create_job` without prefill, or reimplement the upload after reading `OneBlinkUploader.js`. |
| Attachments upload, email attachments               | Same storage upload protocol.                                                                            | Out of scope.                                                                                            |
| `generate-jwt` for app users, `FormsApps.verifyJWT` | Uses key secret and the tenant JWKS.                                                                     | Not needed for these tools.                                                                              |
| PDF generation (`PDF.ts`, POST endpoints)           | Not inspected in detail.                                                                                 | Read `PDF.ts` before deciding.                                                                           |

Client-side validation can stay. `src/lib/forms-schema` and `forms-validation` are plain Joi code with no key dependency. Either import them from the published package (it brings other dependencies) or vendor the needed modules. The package is MIT licensed.

## 5. Proposed client

A small module in `src/` replaces the SDK:

```ts
type OneBlinkClientOptions = {
  apiOrigin: string // from config, not from callers
  getToken: () => string // the verified caller's token, per request
  fetch?: typeof fetch
}
```

Design rules, matching the repository's security rules:

- **Fixed origin.** The origin comes from configuration. Paths are built from templates, never from caller strings. Path segments pass through `encodeURIComponent`, and IDs are validated as integers or UUIDs by the tool's zod schema. This prevents SSRF and path traversal.
- **Token per request.** Use `AuthContext.token` for each call. Never store it in module scope (Lambda reuse across callers) and never log it.
- **Timeout and size cap.** Use `AbortSignal.timeout` and a maximum response size before parsing.
- **Errors.** Mirror the SDK's `getResponseErrorMessage` (use the JSON `message` for JSON responses, text otherwise), but return a generic message to the MCP client and log details server-side.
- **No retries for writes.** Reads may retry once on 502, 503 or 504.
- **Pagination.** Expose `limit` and `offset` and return `nextOffset`. Cap `limit` per tool.
- **Projection.** Strip secrets from integration responses before returning them.

## 6. The authentication question

Replacing keys with the Cognito token moves the risk from "a shared key" to "will the API accept this token". Four points decide whether the plan works:

1. **Token type.** The skill reports that the Console sends the Cognito **ID** token, and that an access token worked for "some GETs" but writes and lookups returned `401 Invalid "aud" claim`. This server currently verifies **access** tokens only (`tokenUse: 'access'` in `src/auth.ts`). MCP clients usually send the access token. Whether the API accepts the access token for each Tier 1 read is **Unverified**.
2. **Client allow-list.** An `aud` check suggests the API may accept only app client IDs it knows. This server's app client was created by hand (`docs/auth-runbook.md`). The API may reject it regardless of token type. If so, OneBlink must allow-list the client, or this approach is blocked.
3. **Passthrough.** `docs/auth-findings.md` already records that the MCP specification forbids passing a client's token on to another service. Forwarding the caller's token to the LCS API is exactly that, unless the LCS API is treated as the same resource the token was issued for (the `resource` binding test in the findings file). The alternative named in the findings is for this server to act as its own authorization server and exchange tokens server-side. That needs a design decision from you.
4. **Scoping.** The findings file also lists "does the API limit data to the user's organisations without extra input" as untested. If the API trusts the token's identity and the user's role, least privilege improves compared with one shared key (each user keeps their own Console role, and OneBlink's audit trail shows the real user). If it does not, the server must filter by `organisationId` itself.

## 7. Probes to run before building

Use a real test-pool token. Do not paste tokens into documents or logs.

1. `GET /organisations` with the **access** token, then with the **ID** token. Records which type the API accepts, and the user's `organisationId`.
2. `GET /v2/forms?formsAppEnvironmentId=<id>&limit=1` with each token type.
3. `GET /form-submission-meta?formId=<id>&limit=1`, then `GET /storage/forms/<id>/submissions/<submissionId>` with the same token.
4. Repeat probe 1 with a token from this server's own app client (not the Console's client). A rejection means the client allow-list applies.
5. `GET /v2/forms` with an `organisationId` or environment ID from another organisation. A 403 or empty result means the API enforces scoping.
6. A harmless write with a throwaway `TEST-` form: `POST /forms`, then `PUT /forms/{id}`. This confirms writes accept the chosen token type. It requires your explicit go-ahead, and the form must be archived afterwards.

Outcomes:

- **Probes 1 to 3 pass with the access token from this server's client:** build Tier 1 on raw calls, forwarding the token, after deciding the passthrough question.
- **Only the ID token works, or only the Console's client is accepted:** the pool or the API needs a change by OneBlink, or the server needs its own token exchange. Keep the developer-key path as a fallback for the unscoped tools, stored in Secrets Manager.
- **Scoping not enforced:** add server-side `organisationId` filtering before exposing any tool.

## 8. Build order

1. `OneBlinkClient` with unit tests (path building, error mapping, token handling, timeouts).
2. Local Tier 2 tools (schema validation, element types, reference finder), reusing the SDK's Joi schemas. These need no API access.
3. Tier 1 reads, starting with `list_organisations`, `search_forms`, `get_form` and `search_submissions`, once the probes pass.
4. `get_submission_data` with response caps and access logging.
5. Writes, with snapshots, after the scoping outcome is known.
