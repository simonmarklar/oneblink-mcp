# Probe report: OneBlink raw API client

The maintainer runs `npm run probe:setup` once, then `npm run probe:all`. `probe:all` logs in to Cognito, runs the probes and rewrites the block between the `probe-results` markers under Results. Text outside the markers is manual and is never touched. The manual `npm run probe` path (see `scripts/probe.ts`) still works, and its fragments can be pasted into the template sections. Never record token values, secrets or submission content.

## Decisions

| ID  | Decision                                                                                                                                                          | Date       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| D1  | Token forwarding. The MCP server forwards the caller's Cognito access token to the OneBlink API. Probe 1 confirms the API accepts it.                             | YYYY-MM-DD |
| D2  | No developer-key fallback. If the API rejects access tokens, work stops and the rejection is reported.                                                            | YYYY-MM-DD |
| D3  | Conditional tool work. Tool implementation depends on probe results.                                                                                              | YYYY-MM-DD |
| D4  | Tier 2 validation imports the Joi forms-schema and forms-validation modules from `@oneblink/sdk`. Validation only, no key authentication, no `@oneblink/storage`. | YYYY-MM-DD |

### D1 conflict with the passthrough restriction

`docs/auth-findings.md` records that the MCP specification forbids passing client tokens through to other services, and names an alternative (the server acting as its own authorization server and keeping the pool's tokens server-side). D1 conflicts with that restriction.

### Assumption

The OneBlink API is a resource the caller's token was issued for. The probes below test this assumption.

## Results

Each probe records the HTTP status, token type and conclusion. The generated block comes first. The template sections below it are for manual notes.

<!-- probe-results:start -->
<!-- probe-results:end -->

### Probe 1: `GET /organisations` with access token, then ID token

- HTTP status:
- Token type:
- Conclusion:
- If rejected, status and error text:

### Probe 2: `GET /v2/forms?limit=1` with each token type

- HTTP status:
- Token type:
- Conclusion:

### Probe 3: `GET /form-submission-meta` and `GET /storage/forms/{formId}/submissions/{submissionId}`

- HTTP status:
- Token type:
- Conclusion:

### Probe 4: Token from the MCP server's own app client

- HTTP status:
- Token type:
- Conclusion:
- If rejected, status and error text:

### Probe 5: Another organisation's forms

- HTTP status:
- Token type:
- Conclusion:
- Scoping_Enforced: (true / false)

### Probe 6: Write to a throwaway `TEST-` form, then archive it

- HTTP status (create):
- HTTP status (archive):
- Token type:
- Conclusion:
- Maintainer approval (name, date, recorded before the write):
- Throwaway form archived (yes / no, form name):

## Summary

- Scoping_Enforced:
- Probe 1 or Probe 4 rejected the access token (stop all later tasks if yes):
- Probe 3 accepted the access token for submission data (task 10 runs only if yes):
- Probe 6 accepted the access token for writes (task 12 runs only if yes):
