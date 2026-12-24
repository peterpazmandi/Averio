# ADR-076: Single active editor for shared receipt reviews

Status: Accepted

## Context

A shared receipt has one persisted review revision. Whole-review optimistic concurrency prevents stale overwrites but does not make parallel edits collaborative. Conflicts can force a reviewer to copy and reapply corrections.

## Decision

Shared Ready receipts have one server-owned, per-editor-session lease. PostgreSQL atomically acquires it for an active household member and a browser-generated opaque token. Renewals require the same member and token; the lease expires after 90 seconds, and open editors renew every 30 seconds. A normal save-and-close flushes autosave before releasing. An abruptly closed or disconnected editor loses access on expiry. A second tab belonging to the same member cannot edit under a different token.

Other authorized members open a separate read-only view of the latest persisted review. They can request to take over; the current reviewer sees the request and can save and release. A request does not forcibly evict an active editor or reserve the receipt indefinitely. When the lease is free, a member explicitly acquires it and reloads the latest saved review before editing.

Shared review writes and transaction posting check the member, lease token, scan version and review revision. The final compare-and-set is inside the ledger transaction. Sharing changes, posting, discarding and expiry clear lease state. Private receipt editing retains its existing revision-based flow. Sharing remains explicitly opt-in; membership and receipt authorization are required for all presence operations.

The existing authenticated notification SignalR connection carries content-free ReceiptReviewChanged and ReceiptInboxChanged invalidation hints to active members of the shared receipt's household. The client reloads authorized HTTP state; it does not transmit receipt content or session tokens via SignalR. A five-second observer poll and ten-second editor presence poll recover missed events. The lease is enforced by PostgreSQL even if SignalR is unavailable.

The UI-session presence endpoint is accessed by the existing receipt review view-model client. X-Receipt-Editor carries the session token, and X-Receipt-Review-Version carries the final persisted review revision. The existing generated ledger request body is unchanged.

## Consequences

Deploy migration 20261225090000_AddReceiptReviewLease before the updated API. A shared review is sequentially collaborative, not a simultaneous text-editing session. If the lease expires with local unsaved edits, the old editor cannot save or post; the UI preserves the local corrections for copying before reopening. No additional receipt scan or AI call is required.
