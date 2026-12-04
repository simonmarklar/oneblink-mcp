# Probe report

Records the decisions and probe results for the OneBlink raw API client (spec: `.kiro/specs/oneblink-raw-api-client`). The probes are described in `docs/research-sdk-to-raw-api.md`, section 7.

Rules for this document:

- Record the request, token type, HTTP status and conclusion only.
- Never record token values, secrets or submission content.
- The maintainer runs the probes. Run `npm run probe` for Probes 1 to 5, and `npm run probe -- --approve-probe-6` for Probe 6. Paste the output fragments into the sections below.

Environment variables read by the harness (values come from the maintainer's shell, never from files):

| Variable                                                             | Used by           |
| -------------------------------------------------------------------- | ----------------- |
| `ONEBLINK_API_ORIGIN`                                                | all probes        |
| `PROBE_ACCESS_TOKEN`, `PROBE_ID_TOKEN`                               | probes 1 to 3, 5, 6 |
| `PROBE_APP_CLIENT_ACCESS_TOKEN`                                      | probe 4           |
| `PROBE_FORMS_APP_ENVIRONMENT_ID`                                     | probes 2, 4, 6    |
| `PROBE_FORM_ID`, `PROBE_SUBMISSION_ID`                               | probe 3           |
| `PROBE_OTHER_ORGANISATION_ID`, `PROBE_OTHER_FORMS_APP_ENVIRONMENT_ID` | probe 5           |

## Decisions

The decision date column holds the date each decision was written into this report. The maintainer should replace it with the date the decision was actually made if that differs.

| ID  | Decision                                                                                                                                                                                                                                                                         | Decision date |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| D1  | Token forwarding. The MCP server forwards the caller's Cognito access token to the OneBlink API. Probe 1 confirms the API accepts that token.                                                                                                                                      | 2026-12-04    |
| D2  | No developer-key fallback. If the API rejects access tokens, work stops and the rejection is reported. No developer key, Secrets Manager key path or token exchange is built as a substitute.                                                                                      | 2026-12-04    |
| D3  | Conditional tool work. Tool implementation depends on probe results.                                                                                                                                                                                                             | 2026-12-04    |
| D4  | Tier 2 validation imports the Joi forms-schema and forms-validation modules from `@oneblink/sdk`. The dependency serves validation only. No key authentication and no `@oneblink/storage`.                                                                                          | 2026-12-04    |

### D1 conflicts with the passthrough restriction in `docs/auth-findings.md`

`docs/auth-findings.md` ("Known gaps in this proof of concept", token forwarding) notes that the MCP specification forbids passing client tokens through to other services. D1 forwards the caller's token to the OneBlink API, which conflicts with that restriction.

### Assumption

The OneBlink API is treated as a resource the caller's token was issued for. Probes 1 and 4 test this assumption. If either is rejected, D2 applies and Tier 1 and Tier 3 work stops.

## Summary of gating values

| Item                | Value                                    | Effect                                                                  |
| ------------------- | ---------------------------------------- | ----------------------------------------------------------------------- |
| `Scoping_Enforced`  | _not yet recorded_ (`true` or `false`)   | `false` requires task 11 before any Tier 1 tool is registered.          |
| Probe 3 outcome     | _not yet recorded_                       | Rejected access token on submission data means task 10 is skipped.      |
| Probe 6 outcome     | _not yet recorded_                       | Rejected writes mean task 12 is skipped.                                |
| Probe 1 or 4 reject | _not yet recorded_                       | A rejection stops all later tasks (D2).                                 |

## Probe 1: `GET /organisations`

Access token and ID token.

- Request:
- Token type:
- HTTP status:
- Conclusion:

## Probe 2: `GET /v2/forms?limit=1`

Each token type.

- Request:
- Token type:
- HTTP status:
- Conclusion:

## Probe 3: submission metadata and submission data

`GET /form-submission-meta` and `GET /storage/forms/{formId}/submissions/{submissionId}`.

- Request:
- Token type:
- HTTP status:
- Conclusion:

## Probe 4: token from the MCP server's own app client

- Request:
- Token type:
- HTTP status:
- Conclusion:
- Rejection status and error text (if rejected):

## Probe 5: another organisation's forms

- Request:
- Token type:
- HTTP status:
- Conclusion:
- Scoping_Enforced:

## Probe 6: guarded write to a throwaway `TEST-` form

Run only after the maintainer approves it.

- Request:
- Token type:
- HTTP status:
- Conclusion:
- Maintainer approval (name and date):
- Archive record (form ID and confirmation the form was archived):
