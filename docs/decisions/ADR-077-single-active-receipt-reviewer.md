# ADR-077: Single active editor for shared receipt reviews

Status: Accepted

## Context

A shared receipt has one persisted review revision. Whole-review optimistic concurrency prevents stale overwrites but does not make parallel edits collaborative. Conflicts can force a reviewer to copy and reapply corrections.

## Decision

Shared Ready receipts have one server-owned, per-editor-session lease. PostgreSQL atomically acquires it for an active household member and a browser-generated opaque token. Renewals require the same member and token; the lease expires after 90 seconds, and open editors renew every 30 seconds. A normal save-and-close flushes autosave before releasing. An abruptly closed or disconnected editor loses access on expiry. A second tab belonging to the same member cannot edit under a different token.

Other authorized members open a separate read-only view of the latest persisted review. They can request to take over; the current reviewer sees the request and can save and release. The first active request is retained. An approved handover reserves the receipt for the requesting member for 30 seconds; ordinary release remains unreserved. A request never forcibly evicts an active editor. When the lease is free, a member explicitly acquires it and reloads the latest saved review before editing.

Shared review writes and transaction posting check the member, lease token, scan version and review revision. The final compare-and-set is inside the ledger transaction. Sharing changes, posting, discarding and expiry clear lease state. Private receipt editing retains its revision-based flow, including a final atomic review-revision check. Sharing remains explicitly opt-in; membership and receipt authorization are required for all presence operations.

The existing authenticated notification SignalR connection carries content-free ReceiptReviewChanged and ReceiptInboxChanged invalidation hints to active members of the shared receipt's household. The client reloads authorized HTTP state; it does not transmit receipt content or session tokens via SignalR. A five-second observer poll (15 seconds when SignalR is connected) and 15-second editor presence poll recover missed events. Temporary failures trigger three-second retries without declaring confirmed lease loss. The lease is enforced by PostgreSQL even if SignalR is unavailable.

The presence endpoint is described in OpenAPI. Its optional includeReview query returns the authorized saved state and presence in one response from the same receipt row. X-Receipt-Editor carries the session token, and X-Receipt-Review-Version carries the final persisted review revision. The generated ledger request body is unchanged.

## Consequences

Deploy migration 20261225090000_AddReceiptReviewLease before the updated API. A shared review is sequentially collaborative, not a simultaneous text-editing session. If the lease expires with local unsaved edits, the old editor cannot save or post; the UI preserves the local corrections for copying before reopening. No additional receipt scan or AI call is required.

## Browser interruption and emergency recovery

The editor attempts a token-authenticated keepalive release on non-cached pagehide when the latest editor state is acknowledged and no autosave or posting is outstanding. A dirty or in-flight review deliberately retains its lease to avoid racing a final save. Browser termination, network failure, or browser back/forward caching may prevent release; the existing 90-second server expiry is authoritative. Observers display an estimated countdown, indicate a potentially missed heartbeat rather than asserting disconnection, and refresh presence at expiry. An opt-in automatic continuation attempts normal acquisition only after the server reports availability; it does not steal or reserve an active lease.

Shared reviews alone have a short-lived emergency copy of pending editor state in tab-scoped sessionStorage, keyed by signed-in user, household and scan. No image, authentication or lease token is stored. The copy is removed on successful save, explicit discard, identity change or expiration (15 minutes, checked on access). A restored tab can explicitly reapply a copy only when the scan and saved revision still match; a stale copy is copy-only. This is a best-effort recovery aid, not durable storage or a guarantee of recovery after closing a tab/browser. Private reviews retain their server-only autosave behavior.
