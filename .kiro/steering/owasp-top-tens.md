---
inclusion: always
---

# Security Guidance: OWASP Top 10s

Use this guide to spot and fix security issues in this project: a TypeScript MCP server for the OneBlink LCS (built on `@oneblink/sdk`, server code in `src/`), deployed with AWS CDK (`bin/`, `lib/`, tests in `test/`).

Each rule ends with the OWASP risk IDs it addresses. Cite these IDs when you report or fix a finding.

## Risk ID reference

| Prefix       | List                                                                                                                | IDs                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `MCP`        | [OWASP MCP Top 10](https://owasp.org/www-project-mcp-top-10/)                                                       | MCP01 to MCP10                   |
| `A..:2025`   | [OWASP Top 10:2025](https://top10.owasp.org/2025)                                                                   | A01 to A10                       |
| `CNAS-`      | [Cloud-Native Application Security Top 10](https://owasp.org/www-project-cloud-native-application-security-top-10/) | CNAS-1 to CNAS-10 (interim list) |
| `CICD-SEC-`  | [Top 10 CI/CD Security Risks](https://owasp.org/www-project-top-10-ci-cd-security-risks/)                           | CICD-SEC-1 to CICD-SEC-10        |
| `ISR..:2024` | [Top 10 Infrastructure Security Risks](https://github.com/OWASP/www-project-top-10-infrastructure-security-risks)   | ISR01 to ISR10                   |

## How to apply

- Check every code or infrastructure change against the rules below. Fix issues within the scope of the task, and flag out-of-scope issues instead of silently changing them.
- Prefer secure defaults over adding options. When a secure choice conflicts with the request, explain the trade-off and ask.
- Run `npm run verify` after changes. Add tests for security-relevant behavior (input validation, authorization, IAM and encryption assertions in CDK tests).

## MCP server code (`src/`)

- Treat all tool arguments, resource URIs, prompts and `@oneblink/sdk` responses as untrusted. Validate them with a schema (type, length, allowed values) at the tool boundary. (MCP05, MCP06, A05:2025, CNAS-2)
- Never let tool output or retrieved OneBlink data act as instructions. Return data only, and do not embed instructions in tool descriptions or results. (MCP03, MCP06)
- Authenticate callers and authorize each tool call against the caller's identity. (MCP07, A01:2025, A07:2025, CNAS-3)
- Use least-privilege OneBlink credentials. Expose only the tools and scopes that are needed, and do not widen scopes over time. Require explicit confirmation for destructive or write tools. (MCP02, A01:2025)
- Keep secrets (API keys, tokens) out of code, logs, tool results, error messages and tests. Load them at runtime from AWS Secrets Manager or SSM Parameter Store, and prefer short-lived tokens. (MCP01, CNAS-5, A04:2025, ISR07:2024)
- Do not share context across users, sessions or tasks. Return only the data a tool call needs, and exclude personal information from form submissions where possible. (MCP10, ISR08:2024)
- Return generic errors to clients and handle failures explicitly (fail closed). Log details server-side without sensitive data. (A10:2025, ISR08:2024)
- Log tool invocations, authentication events and access decisions in a form that supports investigation. (MCP08, A09:2025, CNAS-10, ISR02:2024)
- Commit `package-lock.json`, install with `npm ci`, review new dependencies, and add one only when needed. Avoid unmaintained packages. (MCP04, A03:2025, CNAS-7, ISR01:2024)
- Avoid `eval`, dynamic `require`/`import` of user input, and shell execution with user input. Use parameterized queries where a datastore is involved. (MCP05, A05:2025, CNAS-2)
- Validate outbound URLs and restrict them to an allowlist to prevent SSRF. (A01:2025, CNAS-2)
- Apply timeouts, payload limits and rate limits to prevent resource exhaustion. (CNAS-9)
- Deploy this server only through the approved CDK stack. Do not create ad hoc or default-credential MCP instances. (MCP09, ISR10:2024)

## Infrastructure (AWS CDK, `lib/`)

- Use least-privilege IAM. Avoid `*` actions or resources unless unavoidable and justified. Scope grants with the CDK `grant*` methods. (A01:2025, CNAS-3, ISR04:2024, ISR09:2024)
- Encrypt data at rest and in transit. Block public access on S3 and other stores, and enforce TLS. (A04:2025, ISR05:2024)
- Do not expose endpoints publicly without authentication and authorization. Restrict security groups and network paths to what is required. (A01:2025, A07:2025, CNAS-6, ISR06:2024, ISR07:2024)
- Avoid insecure or default configuration for cloud resources. (A02:2025, CNAS-1, ISR03:2024)
- Enable logging and monitoring (CloudWatch, access logs) with sensible retention. Do not log secrets. (A09:2025, CNAS-10, ISR02:2024)
- Do not hard-code account IDs, credentials or secrets in stacks. Account and region come from `CDK_DEFAULT_ACCOUNT` and `CDK_DEFAULT_REGION`. (MCP01, CNAS-5, ISR07:2024)
- Tag and document resources so every asset has a known owner and purpose. (CNAS-8, ISR10:2024)
- Set explicit removal policies for stateful resources. Do not destroy data by default. (A06:2025, ISR04:2024)

## CI/CD and supply chain

- Do not commit secrets. Use short-lived credentials (OIDC or role assumption) in pipelines instead of long-lived keys. (CICD-SEC-6, CICD-SEC-2, MCP01)
- Give pipeline roles only the permissions they need, and scope them per pipeline. (CICD-SEC-5, CICD-SEC-2)
- Pin third-party actions and tool versions, and verify artifacts before deployment. (CICD-SEC-3, CICD-SEC-8, CICD-SEC-9, A03:2025, A08:2025, CNAS-4)
- Do not run untrusted input (branch names, PR titles, external code) in pipeline scripts. (CICD-SEC-4, CICD-SEC-7)
- Require review and branch protection before deployment. (CICD-SEC-1)
- Log and monitor pipeline activity. (CICD-SEC-10)

## General design and cryptography

- Use well-established libraries for cryptography and authentication instead of custom code. (A04:2025, A07:2025, ISR05:2024)
- Consider abuse cases and trust boundaries when designing a feature. (A06:2025)
- Do not trust unsigned or unverified data, updates or serialized objects. (A08:2025)
