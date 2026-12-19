# ADR-071 - Billing recovery, guided setup and aggregate measurement

**Status:** Accepted. Extends ADR-068/069/070 with the review fixes and approved Premium improvements.

## Renewal and required cancellation

Persist `CancellationMayBeResumed`, default false, with migration
`20261217132553_BillingCancellationRecovery`. Existing cancellation records retain conservative,
non-resumable semantics because their origin cannot be reconstructed reliably.

A new original-payer cancellation, or a new cancellation observed in Stripe, may be resumed.
Only a current, non-revoked purchase with confirmed cancellation and an active payer/household
can clear that voluntary intent after a verified current Stripe response shows renewal enabled.
An unconfirmed request cannot be erased by a stale provider read. Clearing intent does not extend
paid access: invoice/charge verification remains authoritative. Failures still use the fixed grace boundary.

Owner cancellation of another person's purchase, checkout cancellation, payer departure, archive
and revocation are required cancellations. They cannot be undone through portal renewal. A required
request strengthens any earlier voluntary intent. Existing household serialization protects these
decisions against concurrent departure/provider synchronization. Replacement still requires verified
provider cancellation and ended access.

## Browser and product behavior

Hosted redirects require the originating view to remain mounted and the authentication generation
to remain unchanged. Mutation completion after navigation/logout cannot redirect a later session.
The server's current original-payer checkout takes precedence over historical URL hints.
My purchases redirects expired sessions to login and gives authentication errors a retry action.

The accepted manager's display name is ordinary household metadata, readable by active members;
customer identifiers, invoices, card details, nominee identity and billing authority keep their existing
scopes. Only active member names are resolved.

The owner may choose a guided self-payer flow: explicit nomination confirmation, explicit acceptance,
then an explicit recurring-price confirmation before hosted checkout. Choosing another payer keeps
the nomination/acceptance separation. All steps retain optimistic versions and server authorization.

Premium shows illustrative, clearly labelled benefit examples rather than fabricated household insights.
Actual successful receipt counts use the same UTC upload month/status semantics as receipt accounting,
excluding in-flight and failed work. Unlimited means no monthly scanning cap; configured rolling
24-hour upload protection and scanner availability remain visible. Payment recovery prioritizes the
original payer's hosted payment-method action and shows the grace deadline.

## Measurement

`Averio.Billing` emits bounded stage/environment counters for page/benefit engagement, nomination,
acceptance, checkout reservation, verified activation, failed renewal, cancellation and resumption.
Browser engagement accepts only two known stages after active household authorization and normal CSRF.
These are operational event counts, not unique-person attribution or an accounting ledger. Metrics
are process-local until a collector stores them; retries, restarts and failed transactions can affect
observations. No IDs, hosted URLs, card/receipt contents or financial amounts are metric labels.

Existing `Averio.Receipts` token/outcome meters plus an operator-only read-only cohort/household
usage report support cost and conversion analysis. No external analytics provider, tracking cookie,
public operator endpoint or live pricing is introduced. Actual costs come from provider invoices,
not an invented cost per scan. See [billing measurement](../premium-billing-measurement.md).
