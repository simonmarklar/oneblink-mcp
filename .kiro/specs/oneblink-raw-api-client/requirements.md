# Requirements Document

## Introduction

This feature replaces the `@oneblink/sdk` developer-key authentication path with a raw-HTTP client that calls the OneBlink API using the verified caller's own Cognito access token. It follows `docs/research-sdk-to-raw-api.md`.

Decision record:

- **D1. Token forwarding.** The MCP_Server forwards the caller's Cognito access token to the OneBlink_API. An audience probe (Probe 1) confirms the OneBlink_API accepts that token. Forwarding an upstream token conflicts with the MCP specification's token-passthrough prohibition recorded in `docs/auth-findings.md`. The decision treats the OneBlink_API as a resource the token was issued for, and the probes verify that assumption.
- **D2. No developer-key fallback.** If the OneBlink_API rejects access tokens, work stops and the rejection is reported. No developer key, Secrets Manager key path, or token exchange is built as a substitute.
- **D3. Conditional tool work.** Tool implementation depends on probe results.
- **D4. Tier 2 validation.** Tier 2 validation imports the Joi forms-schema and forms-validation modules from `@oneblink/sdk`. The dependency serves validation only. No key authentication and no `@oneblink/storage` are used.

Out of scope: `generateFormUrl`, `generateSubmissionDataUrl`, `createJob` with prefill data, attachment upload, PDF generation, and delete tools.

## Glossary

- **MCP_Server**: The TypeScript MCP server in `src/` that exposes tools to MCP clients.
- **Caller**: The authenticated user whose Cognito access token the MCP_Server has verified for the current request.
- **Caller_Token**: The verified Cognito access token of the Caller for the current request.
- **OneBlink_API**: The OneBlink LCS REST API at the fixed origin from configuration.
- **OneBlink_Client**: The raw-HTTP module in `src/` that sends requests to the OneBlink_API.
- **API_Origin**: The OneBlink_API origin read from configuration at startup.
- **Path_Template**: A fixed path pattern with named segments, defined in code, used to build a request path.
- **Probe**: A documented manual request against the OneBlink_API using a test-pool token that records whether the OneBlink_API accepts a given token or behaviour.
- **Probe_Report**: The document recording the request, token type, response status and conclusion of each Probe, without token values.
- **Tier_1_Tool**: A read-only MCP tool: `list_organisations`, `search_forms`, `get_form`, `search_submissions`, or `get_submission_data`.
- **Tier_2_Tool**: A local MCP tool that validates form definitions without calling the OneBlink_API.
- **Tier_3_Tool**: An MCP tool that creates or updates OneBlink resources.
- **Snapshot**: A copy of a resource, read before a write and stored so the write can be reverted manually.
- **Generic_Client_Error**: An error message returned to the MCP client that contains no upstream response body, token, or internal detail.
- **Integration_Projection**: A response object limited to the name, type and ID fields of an integration or API record.
- **Scoping_Enforced**: The state, determined by Probe 5, in which the OneBlink_API denies or empties results for organisations the Caller does not belong to.

## Requirements

### Requirement 1: Decision record

**User Story:** As a maintainer, I want the token-forwarding decision and its assumptions recorded, so that later work can trace why the MCP_Server forwards the Caller_Token.

#### Acceptance Criteria

1. THE Probe_Report SHALL record decisions D1 to D4 with the date each decision was made.
2. THE Probe_Report SHALL record the conflict between D1 and the passthrough restriction in `docs/auth-findings.md`.
3. THE Probe_Report SHALL record the assumption that the OneBlink_API is a resource the Caller_Token was issued for.

### Requirement 2: Probes before tools

**User Story:** As a maintainer, I want six probes run and recorded before any tool is built, so that tool work rests on observed API behaviour.

#### Acceptance Criteria

1. THE Probe_Report SHALL contain results for Probe 1 (`GET /organisations` with an access token and with an ID token) before any Tier_1_Tool implementation starts.
2. THE Probe_Report SHALL contain results for Probe 2 (`GET /v2/forms` with `limit=1` for each token type), Probe 3 (`GET /form-submission-meta` and `GET /storage/forms/{formId}/submissions/{submissionId}`), Probe 4 (a token from the MCP_Server's own app client), Probe 5 (a request for another organisation's forms) and Probe 6 (a write to a throwaway `TEST-` form).
3. WHEN Probe 6 is requested, THE Probe_Report SHALL record the explicit approval of the maintainer before the write is made.
4. WHEN Probe 6 completes, THE Probe_Report SHALL record that the throwaway form was archived.
5. THE Probe_Report SHALL exclude token values, secrets and submission content.
6. THE Probe_Report SHALL record the HTTP status, token type and conclusion for each Probe.

### Requirement 3: Stop on rejected access tokens

**User Story:** As a maintainer, I want work to stop if the OneBlink_API rejects access tokens, so that no weaker authentication path is introduced.

#### Acceptance Criteria

1. IF the OneBlink_API rejects the access token from the MCP_Server's own app client in Probe 1 or Probe 4, THEN THE Probe_Report SHALL record the rejection and the status and error text returned.
2. IF the OneBlink_API rejects the access token from the MCP_Server's own app client in Probe 1 or Probe 4, THEN the implementer SHALL stop Tier_1_Tool and Tier_3_Tool work and report the rejection to the maintainer.
3. THE MCP_Server SHALL authenticate to the OneBlink_API using only the Caller_Token.
4. IF Probe 3 shows that the access token is rejected for `GET /storage/forms/{formId}/submissions/{submissionId}`, THEN the implementer SHALL omit `get_submission_data` and report the rejection.
5. IF Probe 6 shows that writes reject the access token, THEN the implementer SHALL omit all Tier_3_Tools and report the rejection.

### Requirement 4: Fixed origin and safe paths

**User Story:** As a security reviewer, I want the OneBlink_Client to call only a fixed origin with safely built paths, so that callers cannot redirect requests or traverse paths.

#### Acceptance Criteria

1. THE OneBlink_Client SHALL read the API_Origin from configuration and SHALL NOT accept an origin from tool arguments.
2. THE OneBlink_Client SHALL build every request path from a Path_Template.
3. WHEN a Path_Template segment is filled, THE OneBlink_Client SHALL apply `encodeURIComponent` to the value.
4. WHEN a Tier_1_Tool argument is used as a path segment, THE MCP_Server SHALL validate the argument with a zod schema restricted to an integer or a UUID.
5. IF the configured API_Origin is not an `https` URL, THEN THE MCP_Server SHALL fail to start with a configuration error.

### Requirement 5: Per-request token handling

**User Story:** As a security reviewer, I want the Caller_Token handled per request, so that tokens are never shared between callers or leaked.

#### Acceptance Criteria

1. WHEN the OneBlink_Client sends a request, THE OneBlink_Client SHALL set the `Authorization` header to `Bearer` followed by the Caller_Token supplied for that request.
2. THE OneBlink_Client SHALL receive the Caller_Token as a per-request input and SHALL NOT store the Caller_Token in module-level or instance-level state.
3. THE MCP_Server SHALL exclude the Caller_Token from log entries, error messages, tool results and test fixtures.
4. WHEN two requests from different Callers run in the same Lambda execution environment, THE OneBlink_Client SHALL send each request with the Caller_Token of its own Caller.

### Requirement 6: Timeouts and size cap

**User Story:** As an operator, I want bounded requests and responses, so that a slow or large upstream response cannot exhaust the server.

#### Acceptance Criteria

1. WHEN the OneBlink_Client sends a request, THE OneBlink_Client SHALL abort the request after a configured timeout in milliseconds.
2. WHILE the OneBlink_Client reads a response body, THE OneBlink_Client SHALL abort the read when the body exceeds a configured maximum size in bytes.
3. IF a request times out or a response exceeds the maximum size, THEN THE OneBlink_Client SHALL return a Generic_Client_Error.
4. THE MCP_Server SHALL define default values for the timeout and the maximum response size in `src/config.ts`.

### Requirement 7: Generic client errors

**User Story:** As a security reviewer, I want upstream errors hidden from clients and logged on the server, so that internal detail does not leak.

#### Acceptance Criteria

1. IF the OneBlink_API returns a non-success status, THEN THE OneBlink_Client SHALL return a Generic_Client_Error that includes the HTTP status class and no upstream body.
2. IF the OneBlink_API returns a non-success status, THEN THE OneBlink_Client SHALL log the status, the Path_Template name and the upstream error message on the server.
3. WHEN the OneBlink_API returns a JSON response with a `message` field, THE OneBlink_Client SHALL use the `message` field as the logged upstream error message.
4. WHEN the OneBlink_API returns a non-JSON error response, THE OneBlink_Client SHALL use the response text as the logged upstream error message.
5. WHEN the OneBlink_API returns 403 for the submission data path, THE OneBlink_Client SHALL report the submission data as not available.

### Requirement 8: Read-only retries

**User Story:** As an operator, I want limited retry behaviour, so that transient upstream failures on reads recover without duplicating writes.

#### Acceptance Criteria

1. WHEN a read request receives a 502, 503 or 504 response, THE OneBlink_Client SHALL retry the request once.
2. IF the retried read request fails, THEN THE OneBlink_Client SHALL return a Generic_Client_Error.
3. WHEN a write request fails, THE OneBlink_Client SHALL return a Generic_Client_Error without retrying.

### Requirement 9: Capped pagination

**User Story:** As an MCP client user, I want paginated results with a cap, so that large result sets are returned in controlled pages.

#### Acceptance Criteria

1. WHERE a Tier_1_Tool lists results, THE MCP_Server SHALL accept `limit` and `offset` arguments validated by a zod schema.
2. THE MCP_Server SHALL enforce a maximum `limit` per Tier_1_Tool, defined in the tool's schema.
3. WHEN the OneBlink_API returns `meta.nextOffset`, THE MCP_Server SHALL include `nextOffset` in the tool result.
4. IF a `limit` argument exceeds the maximum for the tool, THEN THE MCP_Server SHALL return a validation error naming the maximum.

### Requirement 10: Tier 2 local validation

**User Story:** As a form author, I want local validation of form definitions, so that I can check forms without API access.

#### Acceptance Criteria

1. THE MCP_Server SHALL import the Joi forms-schema and forms-validation modules from `@oneblink/sdk` for Tier_2_Tools.
2. THE MCP_Server SHALL use the `@oneblink/sdk` dependency for validation only and SHALL NOT construct SDK API classes or developer-key credentials.
3. THE MCP_Server SHALL NOT depend on `@oneblink/storage`.
4. WHEN a Tier_2_Tool receives a form definition, THE MCP_Server SHALL validate the form definition without sending a request to the OneBlink_API.
5. IF a form definition fails validation, THEN THE Tier_2_Tool SHALL return the list of validation messages with the path of each failing element.
6. WHEN Tier_2_Tool work starts, THE implementer SHALL confirm that the SDK modules are importable without side effects at module load.

### Requirement 11: Tier 1 read tools

**User Story:** As an MCP client user, I want read tools for organisations, forms and submissions, so that I can look up OneBlink data with my own permissions.

#### Acceptance Criteria

1. WHEN a Caller invokes `list_organisations`, THE MCP_Server SHALL request `GET /organisations` with the Caller_Token and return the organisations.
2. WHEN a Caller invokes `search_forms`, THE MCP_Server SHALL request `GET /v2/forms` with the validated `formsAppEnvironmentId`, `formsAppId`, `name`, `isAuthenticated`, `limit` and `offset` arguments.
3. WHEN a Caller invokes `get_form`, THE MCP_Server SHALL request `GET /v2/forms/{formId}` with `injectForms=false`.
4. WHEN a Caller invokes `search_submissions`, THE MCP_Server SHALL require `formId` and request `GET /form-submission-meta` with the validated filter arguments.
5. THE MCP_Server SHALL validate all Tier_1_Tool arguments with a zod schema that defines type, length and allowed values.
6. THE MCP_Server SHALL return OneBlink_API data as data only and SHALL NOT include instructions in tool descriptions or results.
7. THE Tier_1_Tools SHALL be implemented in the order `list_organisations`, `search_forms`, `get_form`, `search_submissions`.

### Requirement 12: Submission data read

**User Story:** As a security reviewer, I want submission data read with logging and caps, so that sensitive submission content is accessed in a controlled way.

#### Acceptance Criteria

1. WHEN a Caller invokes `get_submission_data`, THE MCP_Server SHALL request `GET /storage/forms/{formId}/submissions/{submissionId}` with the Caller_Token using the OneBlink_Client.
2. WHERE a `versionId` or `asSubmitted` argument is supplied, THE MCP_Server SHALL pass the validated value as a query parameter.
3. WHEN a Caller invokes `get_submission_data`, THE MCP_Server SHALL write an access log entry containing the Caller identity, `formId` and `submissionId` and no submission content.
4. IF the submission data response exceeds the maximum response size, THEN THE MCP_Server SHALL return a Generic_Client_Error.
5. THE MCP_Server SHALL implement `get_submission_data` after the four other Tier_1_Tools.

### Requirement 13: Integration projection

**User Story:** As a security reviewer, I want integration responses projected to safe fields, so that credential values never reach MCP clients.

#### Acceptance Criteria

1. WHERE a tool returns integration or API records, THE MCP_Server SHALL return an Integration_Projection.
2. THE Integration_Projection SHALL contain only the name, type and ID fields.
3. IF an integration record contains fields beyond the Integration_Projection, THEN THE MCP_Server SHALL omit those fields from the tool result and from log entries.

### Requirement 14: Server-side organisation filtering

**User Story:** As a security reviewer, I want server-side organisation filtering when the API does not enforce scoping, so that Callers see only their own organisations' data.

#### Acceptance Criteria

1. IF Probe 5 shows Scoping_Enforced is false, THEN THE MCP_Server SHALL filter each Tier_1_Tool result by the organisation IDs returned by `list_organisations` for the Caller.
2. IF Probe 5 shows Scoping_Enforced is false, THEN THE MCP_Server SHALL NOT expose any Tier_1_Tool until the filtering is implemented and tested.
3. IF a Tier_1_Tool request names an organisation the Caller does not belong to and Scoping_Enforced is false, THEN THE MCP_Server SHALL return a Generic_Client_Error without calling the OneBlink_API for that organisation.
4. THE Probe_Report SHALL record the Scoping_Enforced value.

### Requirement 15: Tier 3 guarded writes

**User Story:** As a form author, I want guarded write tools added later, so that changes are reversible and deliberate.

#### Acceptance Criteria

1. THE MCP_Server SHALL implement Tier_3_Tools only after the Tier_1_Tools and Probe 6 have been completed.
2. WHEN a Caller invokes a Tier_3_Tool that updates an existing resource, THE MCP_Server SHALL read the resource and store a Snapshot before sending the write.
3. WHEN a Caller invokes a Tier_3_Tool, THE MCP_Server SHALL require an explicit confirmation argument set to true before sending the write.
4. IF the confirmation argument is missing or false, THEN THE Tier_3_Tool SHALL return the proposed change without sending the write.
5. WHERE `update_form` is invoked with an override-lock argument, THE MCP_Server SHALL add `overrideLock=true` to the request only when the Caller sets the argument to true.
6. THE MCP_Server SHALL NOT expose any tool that sends a `DELETE` request to the OneBlink_API.
7. WHEN a Tier_3_Tool sends a write, THE MCP_Server SHALL write a log entry with the Caller identity, tool name and resource ID.

### Requirement 16: Build order

**User Story:** As a maintainer, I want the work delivered in a fixed order, so that each stage is verified before the next depends on it.

#### Acceptance Criteria

1. THE implementer SHALL deliver the work in this order: Probes, OneBlink_Client with unit tests, Tier_2_Tools, Tier_1_Tools, `get_submission_data`, Tier_3_Tools.
2. THE OneBlink_Client unit tests SHALL cover path building, error mapping, token handling, timeouts, the response size cap, the read retry, and the absence of write retries.
3. WHEN a stage is complete, THE implementer SHALL run `npm run verify` and confirm it passes before starting the next stage.
4. THE MCP_Server SHALL define Tier_3_Tools with authorization checks on each call using the Caller identity.

### Requirement 17: Excluded capabilities

**User Story:** As a maintainer, I want excluded capabilities documented, so that the scope boundary is clear.

#### Acceptance Criteria

1. THE MCP_Server SHALL NOT implement `generateFormUrl`, `generateSubmissionDataUrl`, `createJob` with prefill data, attachment upload, or PDF generation in this feature.
2. THE README SHALL list the excluded capabilities and the reason each requires a developer key or the storage upload protocol.
