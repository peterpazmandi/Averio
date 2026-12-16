# ADR-067 · Shared household entitlements

**Status:** Accepted for the entitlement foundation.

Supersedes the plan-resolution portions of ADR-064 and ADR-065. Their reporting, privacy,
receipt accounting, idempotency, retention and operational rules remain applicable.

## Decision

One household receives one capability set. Administrative ownership, payment administration,
membership and financial visibility remain separate. This PR adds no checkout or billing authority.

The agreed launch offer is **USD 9.90 per household per month**. This supersedes the earlier
EUR 4.99 proposal. No provider product, tax treatment, subscription or charge is created by this PR.
Confirm the final customer-facing tax-inclusive presentation before implementing checkout.

Premium includes advanced Statistics and **unlimited monthly receipt scanning**.
Free keeps its configured successful-scan allowance (default 10 per UTC month).
Unlimited is represented by a nullable monthly limit, not a large numeric allowance.
Successful usage is still counted, including during Premium. If access expires mid-month,
the Free limit applies to that month's existing usage; existing scans remain reviewable.
Already admitted work completes normally. Daily rate limits, upload size, infrastructure enablement,
retention and uploader-only image visibility remain in force.

## Shared policy

Application `IHouseholdEntitlements` resolves named capabilities for API handlers and Worker
notification reconciliation. It is an internal policy, not an authorization boundary:
callers must first authorize active household membership and financial visibility.
Statistics validates membership before checking the required capability.
Receipt admission checks access inside the existing household lock.
Monthly review delivery and inbox visibility use the same capability resolver.

Statistics overview retains its compatible Premium boolean and adds capabilities and optional
Premium expiry for frontend state. Receipt capabilities exposes a null monthly limit for unlimited.
React never grants access; the server checks each protected operation.

Goal tracking, deadline amounts, entered monthly plans and goal automation remain Free.
Browser calculations and already downloaded exports cannot be revoked.

## Transitional operator grants

`Entitlements:PremiumHouseholds` maps household UUIDs to exclusive UTC expiry timestamps.
Configure identically on API and Worker; both use the same registration and resolver.
Missing grants mean Free. Expiry is evaluated at request/reconciliation time without a restart.

Existing `Statistics:PremiumHouseholds` remains an explicit legacy beta compatibility source.
It grants the full Premium bundle, including unlimited scans, with no expiry.
Migrate these households to dated grants and remove the old list before paid launch.
Legacy `Receipts:PaidHouseholds` retains its existing dated **receipt-only** scope:
it enables unlimited monthly scans but never Statistics. `PaidMonthlyLimit` is deprecated and ignored.
No expired grant releases already recorded receipt usage or deletes saved preferences.

This deliberately does not introduce subscription tables, payer permissions, trial/grace state,
customer portals or checkout. Those belong to subsequent billing PRs.
Persistent billing projections will replace configuration grants behind this interface.

## Rollout and verification

See [Premium entitlement rollout](../premium-entitlements.md).
