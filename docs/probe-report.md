# Probe Report

Results of the probes in `docs/research-sdk-to-raw-api.md` section 7. The maintainer runs the harness (`npm run probe -- <n>`) and fills in this report. Never record token values, secrets or submission content here.

## Decisions

| ID  | Decision                                                                                                                   | Date decided |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------------ |
| D1  | Forward the caller's Cognito access token to the OneBlink API. Probe 1 confirms the API accepts it.                        | YYYY-MM-DD   |
| D2  | No developer-key fallback. If the API rejects access tokens, stop and report the rejection.                                | YYYY-MM-DD   |
| D3  | Tool implementation is conditional on probe results (Probes 3, 5 and 6 gate the deferred work).                            | YYYY-MM-DD   |
| D4  | Tier 2 validation imports the Joi forms-schema and forms-validation modules from `@oneblink/sdk`. No key auth, no storage. | YYYY-MM-DD   |

### D1 conflict with the passthrough restriction

D1 forwards an upstream token, which conflicts with the MCP specification's token-passthrough prohibition recorded in `docs/auth-findings.md`. The decision assumes the OneBlink API is a resource the Caller_Token was issued for. The probes verify that assumption.

- Assumption verified by Probe 1: TODO (yes / no)

## Probe 1: Organisations with each token type

| Token type | HTTP status | Conclusion |
| ---------- | ----------- | ---------- |
| access     | TODO        | TODO       |
| id         | TODO        | TODO       |

## Probe 2: Forms list with each token type

| Token type | HTTP status | Conclusion |
| ---------- | ----------- | ---------- |
| access     | TODO        | TODO       |
| id         | TODO        | TODO       |

## Probe 3: Submission metadata and submission data

| Request                                                  | Token type | HTTP status | Conclusion |
| -------------------------------------------------------- | ---------- | ----------- | ---------- |
| `GET /form-submission-meta`                              | access     | TODO        | TODO       |
| `GET /storage/forms/{formId}/submissions/{submissionId}` | access     | TODO        | TODO       |

## Probe 4: Organisations with the MCP server's own app client token

| Token type        | HTTP status | Conclusion |
| ----------------- | ----------- | ---------- |
| app-client-access | TODO        | TODO       |

If Probe 1 or Probe 4 shows the access token is rejected, stop all later work and report the rejection.

## Probe 5: Another organisation's forms

| Token type | HTTP status | Conclusion |
| ---------- | ----------- | ---------- |
| access     | TODO        | TODO       |

- Scoping_Enforced: TODO (true / false)

## Probe 6: Throwaway `TEST-` form write

| Request                     | Token type | HTTP status | Conclusion |
| --------------------------- | ---------- | ----------- | ---------- |
| `POST /forms`               | access     | TODO        | TODO       |
| `PUT /forms/{id}` (archive) | access     | TODO        | TODO       |

- Maintainer approval to run Probe 6 (name and date): TODO
- Throwaway form name: TODO
- Archived (yes / no) and date: TODO
