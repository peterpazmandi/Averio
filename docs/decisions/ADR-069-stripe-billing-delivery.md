# ADR-069 · Stripe checkout and durable billing delivery

**Status:** Accepted for PR3. Extends ADR-067/068 with the explicit Stripe provider decision.

Update 2026-12-18: [ADR-072](ADR-072-stripe-endive-upgrade.md) supersedes this ADR's original API pin and Checkout creation contract. New deployments use `2026-12-16.endive`; retain the historical decisions below for context.

## Provider and rollout boundary

Stripe is the billing provider. The offer is USD 9.90 per household per month, tax inclusive,
with unlimited monthly receipt scanning and no automatic trial. New subscriptions use `stripe`.
Existing historical provider identifiers are never relabeled or transferred. This PR accepts
only sandbox environment/test secret keys and rejects live-mode resources. Live charging is
not supported by this implementation. The customer upgrade/settings UI is a later PR.

Use a small HTTP adapter for Stripe API v1, pinned to `2025-02-24.acacia`, with form parameters,
Bearer authentication and stable idempotency keys for checkout and cancellation. No additional
billing SDK dependency is introduced. Webhook endpoints must use the same event API version.
Stripe Tax is enabled on hosted checkout, with a fixed USD inclusive Price and quantity 1;
no coupons, trials, adaptive currency or price changes are exposed by Averio.

## Checkout and authority

An active, accepted billing manager may reserve one open checkout per household/environment.
The household lock also serializes manager changes, departure and current-subscription retirement.
The reservation commits before the remote request. Retries reuse its UUID, price, creation time,
expiry and idempotency key. A returned URL does not grant paid access. Read-only checkout GETs
never create or expire a remote session; the POST and Worker recover pending attempts.

Before returning a hosted checkout URL, recheck active membership, manager consent and archive
state. Consent loss cancels the attempt, expires an unpaid session, or records purchase cancellation
if payment won the race. A pending session blocks another payer's checkout. A paid/current purchase
blocks replacement until access ends and provider cancellation is verified. For replacement, require
the old Stripe subscription to be actually canceled/expired, not merely scheduled to cancel.

An ambiguous attempt without a known session ID is never recreated beyond 23 hours, because
Stripe may prune idempotency records after 24 hours. It becomes `NeedsReview` and continues to
block duplicate purchases. A verified event can recover its binding and release it safely.
Operators must investigate unresolved attempts; do not blindly delete a reservation.

Each Checkout Session creates its own Stripe customer. This keeps hosted portal scope within
one purchase; another member/manager never receives the original payer's customer, card or invoice
rights. Only the original payer may open that purchase's portal, including after departure.
A server-selected portal configuration must disable subscription updates and allow only
period-end subscription cancellation. Hosted return URLs come from server configuration.

## Verified lifecycle projection

The anonymous endpoint accepts at most 256 KiB and verifies the exact raw bytes against the
`Stripe-Signature` timestamp and any valid v1 HMAC-SHA256 signature, with five-minute tolerance.
Only this exact POST is exempt from cookie CSRF validation. All checkout, cancellation and portal
mutations retain normal authentication/CSRF. Unknown signed event types are acknowledged.
Supported events with a live-mode flag or mismatched API version are rejected.

Persist only the environment, event ID, delivery timestamps and retry counters. Never persist raw
webhook payloads, addresses, card details, session URLs or provider error bodies. A unique event
key handles duplicate/concurrent delivery. A bounded Worker reads due indexed records, refetches
the authenticated event and current resources, and serializes projection writes under the household
lock. A periodic six-hour reconciliation recovers missing events; failure retries wait five minutes
for purchases and use exponential backoff for events/checkouts. Multiple Workers remain safe through
household serialization, idempotency and unique indexes; duplicate provider reads are acceptable.

Binding requires a known local checkout, its authenticated Session ID, matching customer/subscription,
server-generated metadata, test mode and the fixed offer. Access requires a paid automatic invoice
for that subscription/customer with one non-prorated monthly line at USD 990 cents and a verified,
captured USD 990-cent charge. Credits, out-of-band payments and browser redirects do not grant access.
Old events cannot lower a later paid boundary or reactivate a revoked purchase. The latest failed
renewal starts ADR-068's single seven-day grace window; failed first payments receive no grace.

Full charge refunds and disputes revoke access and persist cancellation intent. Partial refunds do
not revoke the whole subscription. Verified revocation commits independently of cancellation I/O:
a provider outage cannot preserve access after a verified full refund. Cancellation failures retain
intent, retry and never report confirmation until Stripe returns cancellation facts. Cancellation
normally preserves paid-through access; revoked/pending/failed purchases stop future charges promptly.

First verified activation writes one generic in-app notice per active household member in the same
transaction. Existing SignalR/badge publishing follows commit; the durable inbox survives missed
signals. EN/DE/HU text links to Statistics. Activation notices do not send email or lock-screen push.

## Deployment and verification

Apply `20261217065311_StripeBillingDelivery` before API/Worker rollout. Configure identically on
both services; see [Stripe rollout](../stripe-billing.md). No migrations run at normal startup.
The integration reset inventory includes both delivery tables; it still fails closed on schema drift.
Regression tests use synthetic Stripe HTTP responses and an isolated PostgreSQL database. Actual
Stripe Dashboard/CLI sandbox purchase acceptance is a required operational check before live work.
