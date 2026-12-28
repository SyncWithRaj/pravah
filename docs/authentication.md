# Authentication and permissions

Registration creates USER accounts. The development seed creates missing ADMIN, STREAMER and VIEWER identities. File listing and regular downloads remain owner-scoped, including for administrators. A key acts on behalf of its owner.

| Capability | VIEWER | USER | STREAMER | ADMIN |
|---|---|---|---|---|
| Read own metadata, download, request HLS | Yes | Yes | Yes | Yes |
| Read edge health and list own keys | Yes | Yes | Yes | Yes |
| Create or revoke own keys via JWT | No | Yes | Yes | Yes |
| Delete own files | No | Yes | Yes | Yes |
| Upload and create versions | No | No | Yes | Yes |
| Inspect transcodes | No | No | Own | All |
| Purge, replay DLQ, change placement | No | No | No | Yes |
| Audit and revoke other accounts' keys via JWT | No | No | No | Yes |

INTERNAL is reserved for signed service requests. It cannot be assigned by the key creation DTO. Non-admin key issuance uses the caller’s role. An admin may select a user-facing role for a key. A key whose role conflicts with a subsequent non-admin owner role is rejected. Reissue after changes. Expired and revoked keys return 401. The API returns plaintext only at creation. Store it outside the repository.

## Sessions

1. Send credentials over a trusted channel to `POST /auth/login`. Supply the access JWT on protected calls.
2. Exchange the refresh token once. Replace both returned tokens together. Core atomically compares and consumes the old Redis token and stores its successor. A reused token triggers family revocation. Serialize refreshes across callers.
3. If Redis is unavailable, refresh fails closed. Sign in again after recovery. Already issued access tokens can remain valid until expiry.

Defaults are 15 minutes for access, seven days for refresh and a seven-day Redis retention window. Changing the refresh JWT lifetime alone does not change Redis retention. The browser keeps tokens in session storage. Avoid collecting traces, screenshots or logs of login, secret dialogs or signed query strings.
