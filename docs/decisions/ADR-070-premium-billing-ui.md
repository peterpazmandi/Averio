# ADR-070 - Household Premium and self-only purchase screens

**Status:** Accepted for PR4. Extends ADR-067/068/069 without changing financial lifecycle rules.

Presentation update: [ADR-073](ADR-073-household-plan-and-personal-purchases-navigation.md) refines the household plan card and Profile purchase navigation while preserving household-independent payer access.

## Decision

Expose household access at `/app/premium` and the signed-in original payer's purchases at
`/purchases`. The latter requires authentication but no completed onboarding or active old-household
membership. It loads only the self-only purchase API, never old household accounts or transactions.
Profile and onboarding retain an entry point for former payers.

The household billing summary adds resolved Premium/receipt allowance, paid-through/access boundaries,
sandbox/availability state, and explicit action flags. Owner nomination, nominee acceptance, accepted
manager checkout and original-payer portal rights remain distinct. API authorization remains the
authority for every mutation. Manager/nominee display names follow existing billing administration
visibility and are resolved only for active members. Open checkout IDs/status are returned only to
their original payer. Provider customer IDs, invoice details and card data are not added to responses.

Checkout reads include their authoritative household ID so an old-household return cannot confirm a
new household's payment. Existing server-selected root return URLs remain unchanged to preserve
Stripe idempotency request parameters for pending attempts. The root route sends a signed-in checkout
return to Premium, or a portal/onboarding return to My purchases. Only an opaque user-scoped attempt
ID is retained in session storage; no hosted URL or payment data is persisted there.

Payment success requires a matching completed checkout and server-resolved paid Premium state.
Search parameters never grant access. A cancellation response is durable intent, not Stripe's
confirmation. Pending state polls for at most two minutes per watch, stops on errors, and offers
manual refresh. Mutations never retry automatically. Confirmation dialogs capture target IDs and
the nomination version; conflicts refresh the status and require another explicit choice.

Hosted redirects use same-tab navigation only after validating HTTPS and the exact Stripe Checkout
or Billing Portal host. Financial feature caches are invalidated only for the current user's
household when resolved entitlement state changes. Query keys include the signed-in identity.

EN/DE/HU screens use the shared cards, controls, info popovers and responsive confirmation dialogs.
Free goal functionality stays Free; paid UI promotes unlimited scanning and advanced reports.
Billing is still default-off and sandbox-only. This PR adds no migration or live-payment support.

The subsequent review update in ADR-071 extends this original boundary with a cancellation-recovery
migration and the approved product/measurement improvements. Live payments remain unsupported.

## Verification

Browser regressions cover explicit consent, stale versions, failed load/retry, unsafe redirect rejection,
untrusted/cross-household returns, pending cancellation, former-payer query isolation and EN/DE/HU
mobile/desktop light/dark layouts. Persistence and OpenAPI checks cover action flags and privacy.
Actual Stripe/Tax/portal setup needs the [manual local/integration acceptance run](../premium-billing-testing.md).
