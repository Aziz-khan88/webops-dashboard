# Security, Authentication, RBAC & SSRF Protection

> **Navigation:** [Index](./INDEX.md) · [Architecture](./ARCHITECTURE.md) · [Database](./DATABASE.md) · **Security & Auth** · [Brand Scraping](./BRAND_MONITOR_SCRAPING.md) · [Monitoring & Jobs](./MONITORING_JOBS_INTEGRATIONS.md) · [API Reference](./API_REFERENCE.md) · [Frontend UI](./FRONTEND_UI.md) · [Scripts & Tests](./SCRIPTS_AND_TESTS.md)

---

## 1. Authentication & RBAC ([src/server/security/auth.ts](../src/server/security/auth.ts))

- **Password Hashing**: `crypto.scryptSync` with 16-byte random salt (`salt:hexHash`), compared using `crypto.timingSafeEqual`.
- **Session Cookies**: `opspulse_session` (`httpOnly`, `sameSite: "lax"`). Raw 32-byte token lives in the cookie; only its HMAC-SHA256 digest (`SESSION_SECRET`) is persisted in `sessions`.
- **Rate Limiting**: [login/route.ts](../src/app/api/auth/login/route.ts) persists brute-force lockouts in PostgreSQL (`login_rate_limits` via [rateLimit.ts](../src/server/security/rateLimit.ts)) after 10 failed attempts per `ip:email` within 15 minutes (survives restarts and multi-instance deployments).
- **Constant-Time & Fail-Fast Secrets ([secrets.ts](../src/server/security/secrets.ts))**: All shared secrets (`SESSION_SECRET`, `WORKER_SECRET`, `WP_ACTIVITY_WEBHOOK_SECRET`, `TRUSTPILOT_WEBHOOK_SECRET`, `signupInviteCode`) use SHA-256 `crypto.timingSafeEqual` (`timingSafeEqualStrings`), fail fast in `NODE_ENV=production` if unset, and automatically disable `/api/sandbox/*` routes in production.
- **Zod Request Validation ([validation.ts](../src/server/api/validation.ts))**: Runtime schema parsing (`parseJsonBody` + `parsePositiveIntId`) returns structured `400 VALIDATION_ERROR` responses via [http.ts](../src/server/api/http.ts).
- **HTTP Security Headers ([next.config.ts](../next.config.ts))**: Global `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and production `Strict-Transport-Security`.
- **Invite-Gated Signup**: [signup/route.ts](../src/app/api/auth/signup/route.ts) validates `inviteCode` against [workspaceConfig.ts](../src/server/security/workspaceConfig.ts).

### Role Matrix
| Role | Access Groups | Read Access | Mutations (Onboard, Scrape, Probe, Settings) |
| --- | --- | --- | --- |
| `admin` | All groups (bypasses group filter) | All brands & websites | Full access |
| `developer` | Assigned `accessGroups` only | Accessible brands & websites | Allowed within assigned groups |
| `content_editor` | Assigned `accessGroups` only | Accessible brands & websites | WP content tasks & WP delegated admin only |
| `viewer` | Assigned `accessGroups` only | Read-only; public site launch only | Blocked (`403 Forbidden`) |

### Helper Guards Used by Every API Route
- `requireUser()` → throws `AuthError(401)` if unauthenticated.
- `assertRole(user, ["admin", "developer"])` → throws `AuthError(403)`.
- `assertClientAccess(user, client)` / `assertWebsiteAccess(user, websiteId)` → enforces group isolation (`403` on restricted groups).

---

## 2. SSRF-Safe Outbound HTTP Client ([src/server/security/ssrf.ts](../src/server/security/ssrf.ts))

All outbound monitoring probes, discovery lookups, WordPress requests, and brand scrapers pass through `validatePublicDestination()` and `safePublicFetch()`:

1. **Protocol & Hostname Blocking**: Only `http:` / `https:`. Rejects `localhost`, `*.local`, `*.internal`, `*.home.arpa`, `metadata.google.internal`.
2. **DNS-over-HTTPS Resolution**: Resolves IPv4 via `https://1.1.1.1/dns-query` (fallback `8.8.8.8`, then `dns.lookup`) with a 60s cache so DNS never stalls Node's threadpool.
3. **Private IP Filtering (`isPrivateOrLocalIp`)**: Blocks `0.0.0.0/8`, `10.0.0.0/8`, `127.0.0.0/8`, `169.254.0.0/16` (cloud IMDS), `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10` (CGNAT), IPv6 loopback/ULA/link-local, and IPv4-mapped IPv6 (`::ffff:...`).
4. **DNS Rebinding Protection**: Pins the validated IP directly in Node's `http`/`https` `lookup` callback on every single redirect hop (max 4 hops).
5. **Memory & Latency Bounds**: Decompresses `br`/`gzip`/`deflate`, caps body reads (`64 KB` default for probes; configurable `maxBodyBytes` up to `1.2 MB` for deep scraping), and anchors pure TTFB to `connect`/`secureConnect`.

Playwright scraping in [scraperEngine.ts](../src/server/brands/scraperEngine.ts) also pre-validates destinations via `validatePublicDestination()` and blocks private/local subrequests in `page.route()`.

---

## 3. Vault References, Secret Redaction & Audit Logging

- **Opaque Vault Refs ([src/server/security/vault.ts](../src/server/security/vault.ts))**: Stores only pointers like `vault://company/wp/northstar-main` or `1pw://...`. At runtime, `resolveVaultSecret()` looks up `VAULT_SECRET_<SANITIZED_REF>` from `process.env` without ever writing secrets to DB or logs.
- **Secret Redaction ([src/server/security/redaction.ts](../src/server/security/redaction.ts))**:
  - `isSecretColumnName()` strips password/secret/token/private-key columns immediately during spreadsheet parsing ([spreadsheet.ts](../src/server/imports/spreadsheet.ts)).
  - `redactSecrets()` recursively masks sensitive keys in `activity_logs` ([activity.ts](../src/server/activity.ts)) and `background_jobs` ([queue.ts](../src/server/jobs/queue.ts)).
- **Workspace Security Config ([src/server/security/workspaceConfig.ts](../src/server/security/workspaceConfig.ts))**: Persists `signupInviteCode`, `alertWebhookUrl`, and `alertChannelType` (`auto`/`slack`/`discord`/`generic`) in `provider_integrations`.
- **Portal Launch vs. Delegated Sign-In**:
  - [launch/route.ts](../src/app/api/websites/%5Bid%5D/launch/route.ts) logs `portal_launch` only.
  - [delegated-signin/route.ts](../src/app/api/websites/%5Bid%5D/delegated-signin/route.ts) issues 60-second single-use SHA-256-hashed tickets exchanged at [exchange/route.ts](../src/app/api/sandbox/delegated/exchange/route.ts) (`provider_confirmed_signin`), never logging raw tickets.

---

**Related Docs:** [ARCHITECTURE.md](./ARCHITECTURE.md) · [API_REFERENCE.md](./API_REFERENCE.md) · [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md)
