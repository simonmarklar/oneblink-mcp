# Implementation Plan: OneBlink Raw API Client

## Overview

The work is delivered in the build order required by Requirement 16.1: probe harness and report, `OneBlinkClient` with unit tests, Tier 2 validation tools, Tier 1 read tools, then the deferred items (`get_submission_data`, server-side organisation filtering, Tier 3 writes). Each deferred item is gated on a recorded probe result in `docs/probe-report.md`. Implementation language is TypeScript, tested with vitest and fast-check.

Gates:

- Task 2 is a manual stop. The maintainer runs the probes and records the results. If Probe 1 or Probe 4 shows the OneBlink API rejects the app client's access token, stop all later tasks and report the rejection (Requirement 3.2, decision D2).
- Task 10 runs only if Probe 3 shows the access token is accepted for submission data (Requirement 3.4). Otherwise skip it and report.
- Task 11 is required if Probe 5 records `Scoping_Enforced = false`. Tier 1 tools stay unregistered until it is done (Requirement 14.2).
- Task 12 runs only if Probe 6 shows writes accept the access token (Requirement 3.5, 15.1). Otherwise skip it and report.

## Tasks

- [ ] 1. Probe harness and report template
  - [ ] 1.1 Create the probe harness script `scripts/probe.ts`
    - Read the access token and ID token from environment variables supplied by the maintainer. Never print, log or write token values.
    - Implement Probes 1 to 5 as read-only requests against the configured API origin. Probe 1: `GET /organisations` with access and ID token. Probe 2: `GET /v2/forms?limit=1` for each token type. Probe 3: `GET /form-submission-meta` and `GET /storage/forms/{formId}/submissions/{submissionId}`. Probe 4: the same calls with a token from the MCP server's own app client. Probe 5: a request for another organisation's forms.
    - Implement Probe 6 (write to a throwaway `TEST-` form, then archive it) behind an explicit approval flag. Refuse to run without it.
    - Output a Markdown fragment per probe containing the HTTP status, token type and conclusion. Exclude token values, secrets and submission content.
    - Add an npm script to run the harness.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 14.4_

  - [ ] 1.2 Create the Probe_Report template `docs/probe-report.md`
    - Record decisions D1 to D4 with decision dates, the D1 conflict with the passthrough restriction in `docs/auth-findings.md`, and the assumption that the OneBlink API is a resource the Caller_Token was issued for.
    - Add a section per probe (1 to 6) with fields for status, token type and conclusion, plus a `Scoping_Enforced` field and a Probe 6 approval and archive record.
    - _Requirements: 1.1, 1.2, 1.3, 2.6, 3.1, 14.4_

  - [ ]* 1.3 Write unit tests for the harness helpers
    - Test that the report formatter never emits a token value and that Probe 6 refuses to run without the approval flag.
    - _Requirements: 2.3, 2.5_

- [ ] 2. Checkpoint - Manual: maintainer runs probes and records results
  - The maintainer runs the harness and fills in `docs/probe-report.md` for Probes 1 to 6. The implementer does not run probes against the live API.
  - Stop here if Probe 1 or Probe 4 shows the access token is rejected, and report the rejection.
  - Confirm that the report records `Scoping_Enforced`, and the outcomes of Probes 3 and 6, before continuing.
  - _Requirements: 2.1, 2.2, 3.1, 3.2_

- [ ] 3. Configuration and CDK wiring
  - [ ] 3.1 Extend `src/config.ts`
    - Add `apiOrigin`, `requestTimeoutMs` and `maxResponseBytes` to `Config`, and the three new `ENV_KEYS` entries.
    - Define default values for the timeout and size cap.
    - Add `fast-check` as a dev dependency if not already present, and update `package-lock.json`.
    - Validate that `apiOrigin` is an `https` origin with no path, and fail with a configuration error otherwise.
    - _Requirements: 4.1, 4.5, 6.4_

  - [ ] 3.2 Update `lib/oneblink-mcp-stack.ts` and `bin/oneblink-mcp.ts`
    - Add `apiOrigin` (required), `requestTimeoutMs` and `maxResponseBytes` (optional) to the stack props and pass them to the Lambda environment.
    - Read `apiOrigin` from CDK context in `bin/oneblink-mcp.ts` and fail with a missing-context error if absent.
    - _Requirements: 4.1, 4.5, 6.4_

  - [ ]* 3.3 Write property test for origin validation
    - **Property 5: Non-`https` API origins always fail configuration loading**
    - Add to `test/config.test.ts`.
    - **Validates: Requirements 4.5**

  - [ ]* 3.4 Write CDK tests for the new environment variables
    - Extend `test/oneblink-mcp-stack.test.ts`. Assert the new variables are set on the Lambda and that a missing or non-`https` `apiOrigin` fails synth.
    - _Requirements: 4.5, 6.4_

- [ ] 4. OneBlinkClient
  - [ ] 4.1 Create `src/oneblink-errors.ts`
    - Define `GenericClientError` with `kind` (`upstream_error`, `timeout`, `too_large`) and optional `statusClass`. Include no field that can carry a token or upstream body.
    - _Requirements: 6.3, 7.1_

  - [ ] 4.2 Create `src/oneblink-client.ts`
    - Implement `createOneBlinkClient({ apiOrigin, requestTimeoutMs, maxResponseBytes, fetchImpl })` returning `request<T>(options)`.
    - Build paths from a `PathTemplate`, apply `encodeURIComponent` to each param, and resolve against the fixed origin. Take no origin from callers.
    - Set `Authorization: Bearer` from the per-call token only. Hold no token in module or instance state.
    - Apply `AbortSignal.timeout` and a bounded body reader that aborts above `maxResponseBytes` before parsing.
    - Retry a `retryable` GET once on 502, 503 or 504. Never retry POST or PUT.
    - Map failures to `GenericClientError`. Log status, path template name and upstream message (JSON `message` field, else raw text) server-side without the token. Treat a 403 on the submission data path as "not available".
    - _Requirements: 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3, 7.1, 7.2, 7.3, 7.4, 7.5, 8.1, 8.2, 8.3_

  - [ ] 4.3 Write unit tests for the client in `test/oneblink-client.test.ts`
    - Cover path building (including traversal-style inputs), error mapping, token handling and non-leakage, timeouts, the response size cap, the single read retry, and the absence of write retries.
    - _Requirements: 16.2, 4.3, 5.1, 6.1, 6.2, 7.1, 7.5, 8.1, 8.3_

  - [ ]* 4.4 Write property tests for request construction in `test/oneblink-client.property.test.ts`
    - **Property 1: Outgoing Authorization header always carries the caller's own token**
    - **Property 2: Requests never target anything but the configured origin**
    - **Property 3: Path segments are always percent-encoded and cannot introduce extra path segments**
    - **Validates: Requirements 3.3, 4.1, 4.2, 4.3, 5.1, 5.4**

  - [ ]* 4.5 Write property tests for limits and error handling in `test/oneblink-client.errors.property.test.ts`
    - **Property 6: Token values never appear in logs, errors, or tool results**
    - **Property 7: Timeouts abort at the configured duration**
    - **Property 8: Response size cap is a strict boundary**
    - **Property 9: Non-success responses never leak their body, but are always logged with status, path and message**
    - **Property 10: Upstream error message extraction mirrors the response content type**
    - **Property 11: Reads retry exactly once on 502/503/504; writes never retry**
    - **Validates: Requirements 5.3, 6.1, 6.2, 6.3, 7.1, 7.2, 7.3, 7.4, 8.1, 8.2, 8.3**

- [ ] 5. Checkpoint - Client stage complete
  - Run `npm run verify` and confirm it passes before starting Tier 2. Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Tier 2 validation tools
  - [ ] 6.1 Add the `@oneblink/sdk` dependency and confirm import safety
    - Add `@oneblink/sdk` to `package.json` and update `package-lock.json`. Do not add `@oneblink/storage`.
    - Confirm the Joi forms-schema and forms-validation modules import without side effects or network calls, and record the exact import paths.
    - Add a smoke test asserting that importing the modules never invokes `fetch`.
    - _Requirements: 10.1, 10.2, 10.3, 10.6_

  - [ ] 6.2 Create `src/validation-tools.ts`
    - Implement `registerValidationTools(server)` registering `validate_form`.
    - Validate the form definition locally with the SDK Joi modules. Return `{ valid, errors: [{ path, message }] }` from Joi `error.details`. Use no `OneBlinkClient`, no SDK API classes and no developer-key credentials.
    - _Requirements: 10.1, 10.2, 10.4, 10.5_

  - [ ] 6.3 Wire Tier 2 into `src/mcp.ts`
    - Call `registerValidationTools` from `createServer` alongside `whoami`.
    - _Requirements: 10.4_

  - [ ]* 6.4 Write tests for Tier 2 tools in `test/validation-tools.test.ts`
    - **Property 14: Tier 2 validation never calls the OneBlink API**
    - Add unit tests for a valid form, an invalid form and the error path output.
    - **Validates: Requirements 10.4, 10.5**

- [ ] 7. Checkpoint - Tier 2 stage complete
  - Run `npm run verify` and confirm it passes before starting Tier 1. Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Tier 1 read tools
  - [ ] 8.1 Create `src/oneblink-tools.ts` with shared building blocks
    - Define the integer-or-UUID `idSchema`, the pagination schema with per-tool maximum `limit` and a validation message naming the maximum, and the list result mapper that copies `meta.nextOffset` to `nextOffset`.
    - Define the `projectIntegration` helper returning only `id`, `name` and `type`.
    - Define a fixed generic tool error result so no upstream detail reaches the client.
    - Add a `scopingEnforced` constant, set from the Probe 5 result, that gates Tier 1 registration.
    - Create `registerOneBlinkTools(server, client, auth)`, which registers no tools yet.
    - _Requirements: 4.4, 9.1, 9.2, 9.3, 9.4, 11.5, 11.6, 13.1, 13.2, 13.3, 14.2_

  - [ ] 8.2 Implement `list_organisations`
    - `GET /organisations` with `auth.token`. No arguments.
    - _Requirements: 11.1, 11.7_

  - [ ] 8.3 Implement `search_forms`
    - `GET /v2/forms` with validated `formsAppEnvironmentId`, `formsAppId`, `name`, `isAuthenticated`, `limit` and `offset`. Send only the supplied parameters.
    - _Requirements: 11.2, 11.7, 9.1, 9.2_

  - [ ] 8.4 Implement `get_form`
    - `GET /v2/forms/{formId}` with `idSchema` and `injectForms=false`.
    - _Requirements: 11.3, 11.7, 4.4_

  - [ ] 8.5 Implement `search_submissions`
    - `GET /form-submission-meta` with required `formId` and the validated optional filters, `limit` and `offset`.
    - _Requirements: 11.4, 11.7, 9.1, 9.2_

  - [ ] 8.6 Wire Tier 1 into `src/mcp.ts`
    - Call `registerOneBlinkTools(server, client, auth)` from `createServer`, building the client from config once at cold start in `src/lambda.ts` and passing it through. Register tools only when scoping is enforced or filtering is implemented (Requirement 14.2).
    - _Requirements: 5.4, 11.1, 14.2_

  - [ ]* 8.7 Write property tests for Tier 1 tools in `test/oneblink-tools.property.test.ts`
    - **Property 4: The integer-or-UUID schema accepts exactly integers and UUIDs**
    - **Property 12: Pagination arguments are accepted exactly within their bounds, and the maximum appears in rejections**
    - **Property 13: `nextOffset` mirrors the upstream `meta.nextOffset` exactly**
    - **Property 15: `search_forms` query parameters mirror exactly the validated arguments supplied**
    - **Property 16: `get_form` always requests the given form with `injectForms=false`**
    - **Property 17: `search_submissions` always sends `formId` and mirrors supplied optional filters**
    - **Property 20: Integration projection always reduces to exactly `id`, `name`, and `type`**
    - **Validates: Requirements 4.4, 9.1, 9.2, 9.3, 9.4, 11.2, 11.3, 11.4, 13.1, 13.2, 13.3**

  - [ ]* 8.8 Write unit tests for Tier 1 tools in `test/oneblink-tools.test.ts`
    - Test the `list_organisations` wiring, tool results containing data only, generic errors on upstream failure, and the token never appearing in results.
    - _Requirements: 11.1, 11.6, 5.3_

- [ ] 9. Checkpoint - Tier 1 stage complete
  - Run `npm run verify` and confirm it passes before starting deferred items. Ensure all tests pass, ask the user if questions arise.

- [ ] 10. Deferred: `get_submission_data` (gated on Probe 3)
  - Run this task only if `docs/probe-report.md` shows Probe 3 accepted the access token for `GET /storage/forms/{formId}/submissions/{submissionId}`. Otherwise skip it and report the rejection.
  - [ ] 10.1 Implement `get_submission_data` in `src/oneblink-tools.ts`
    - `GET /storage/forms/{formId}/submissions/{submissionId}` through the client, with `idSchema` for `formId` and a UUID check for `submissionId`, and optional validated `versionId` and `asSubmitted` as query parameters.
    - Write an access log entry containing the caller identity, `formId` and `submissionId` only.
    - Return `{ available: false }` on a 403, and a generic error when the response exceeds the size cap.
    - Register it after the other Tier 1 tools.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 7.5, 3.4_

  - [ ]* 10.2 Write tests for `get_submission_data` in `test/oneblink-submission-data.test.ts`
    - **Property 18: `get_submission_data` requests the exact form and submission pair, with optional parameters mirrored**
    - **Property 19: Submission data access logs identity and IDs only, never content**
    - Add unit tests for the 403 and oversized cases.
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4**

- [ ] 11. Deferred: server-side organisation filtering (gated on Probe 5)
  - Required if `docs/probe-report.md` records `Scoping_Enforced = false`. If it records `true`, skip this task and record that in the Probe_Report.
  - [ ] 11.1 Implement filtering in `src/oneblink-tools.ts`
    - Add `filterByCallerOrganisations(items, callerOrgIds)`, applied to each Tier 1 result, and check any organisation argument against the caller's organisation IDs from `list_organisations` before calling the client. Return a generic error without calling the API for a non-member organisation.
    - Enable Tier 1 registration once filtering is in place.
    - _Requirements: 14.1, 14.2, 14.3_

  - [ ]* 11.2 Write property tests for filtering in `test/org-filtering.property.test.ts`
    - **Property 21: Organisation filtering is exactly caller-organisation membership**
    - **Property 22: Requests naming a non-member organisation never reach the OneBlink API**
    - **Validates: Requirements 14.1, 14.3**

- [ ] 12. Deferred: Tier 3 guarded writes (gated on Probe 6)
  - Run this task only if Probe 6 showed that writes accept the access token and the throwaway form was archived. Otherwise skip it and report the rejection.
  - [ ] 12.1 Create `src/oneblink-writes.ts` and register the tools
    - Implement the Tier 3 write tools (for example `create_form` and `update_form`), calling `client.request` with `retryable: false` for POST and PUT.
    - For updates, read the current resource and store a Snapshot before writing. Require `confirm: true`. Without it, return the proposed change and send no write.
    - Add the `overrideLock` argument to `update_form`, adding `overrideLock=true` only when it is exactly `true`.
    - Check authorization on each call using the caller identity, and log caller identity, tool name and resource ID for each write, never the body or token.
    - Expose no tool that sends `DELETE`. Wire the registration into `src/mcp.ts`.
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 16.4, 8.3_

  - [ ]* 12.2 Write tests for Tier 3 tools in `test/oneblink-writes.test.ts`
    - **Property 23: Tier 3 updates always snapshot before writing, and only write on explicit confirmation**
    - **Property 24: `overrideLock=true` is added only when explicitly requested**
    - **Property 25: Writes log caller identity, tool name, and resource ID, never the write body or token**
    - **Validates: Requirements 5.3, 15.2, 15.3, 15.4, 15.5, 15.7**

- [ ] 13. Checkpoint - Deferred items complete
  - Run `npm run verify` and confirm it passes. Ensure all tests pass, ask the user if questions arise.

- [ ] 14. Document tools and excluded capabilities in `README.md`
  - Document the new tools, the `apiOrigin` CDK context value, and the excluded capabilities (`generateFormUrl`, `generateSubmissionDataUrl`, `createJob` with prefill data, attachment upload, PDF generation), with the reason each needs a developer key or the storage upload protocol.
  - _Requirements: 17.1, 17.2_

- [ ] 15. Final checkpoint - Ensure all tests pass
  - Run `npm run verify` and confirm it passes. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. The client unit tests in 4.3 are required because Requirement 16.2 mandates them.
- Task 2 is manual and user-run. Tasks 10, 11 and 12 depend on recorded probe results.
- Each stage ends with `npm run verify` before the next stage starts (Requirement 16.3).
- Property tests validate universal correctness properties. Unit tests validate specific examples and edge cases.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3"] },
    { "id": 2, "tasks": ["2"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2", "3.3", "4.1"] },
    { "id": 5, "tasks": ["3.4", "4.2"] },
    { "id": 6, "tasks": ["4.3", "4.4", "4.5"] },
    { "id": 7, "tasks": ["5"] },
    { "id": 8, "tasks": ["6.1"] },
    { "id": 9, "tasks": ["6.2"] },
    { "id": 10, "tasks": ["6.3", "6.4"] },
    { "id": 11, "tasks": ["7"] },
    { "id": 12, "tasks": ["8.1"] },
    { "id": 13, "tasks": ["8.2"] },
    { "id": 14, "tasks": ["8.3"] },
    { "id": 15, "tasks": ["8.4"] },
    { "id": 16, "tasks": ["8.5"] },
    { "id": 17, "tasks": ["8.6"] },
    { "id": 18, "tasks": ["8.7", "8.8"] },
    { "id": 19, "tasks": ["9"] },
    { "id": 20, "tasks": ["10.1"] },
    { "id": 21, "tasks": ["10.2", "11.1"] },
    { "id": 22, "tasks": ["11.2", "12.1"] },
    { "id": 23, "tasks": ["12.2"] },
    { "id": 24, "tasks": ["13"] },
    { "id": 25, "tasks": ["14"] },
    { "id": 26, "tasks": ["15"] }
  ]
}
```
