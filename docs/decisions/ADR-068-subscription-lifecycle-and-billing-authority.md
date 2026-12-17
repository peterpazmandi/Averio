# ADR-068 · Subscription persistence and billing authority

**Status:** Accepted for billing foundation PR2. Builds on ADR-067; does not enable checkout.

## Persistent identity and scope

A subscription belongs to a household. Its original payer is an immutable user identity,
independent of the household owner and current financial membership. Subscription records retain
provider/customer identifiers internally, status, paid-through boundary, first unpaid renewal,
cancellation request/confirmation timestamps and a concurrency version.

A filtered unique index permits one current subscription per household and billing environment.
Provider subscription identifiers are unique within provider/environment. Foreign keys restrict
accidental deletion of billing history. Sandbox and production are separated by every subscription
read and by database uniqueness constraints; real deployments also use separate databases.

The API and Worker now use an asynchronous database entitlement resolver. This avoids blocking
requests on synchronous database calls. Paid access is evaluated at use time, with no expiry polling
job. Explicit operator grants from ADR-067 remain independent and may extend paid access. Remove
legacy grants when moving a household to normal paid operation.

## Billing authority

The owner nominates an active household member, including themselves, and that person explicitly
accepts. Optimistic concurrency and the household lock protect consent against changed nominations.
A nomination does not authorize charging a card. Actual checkout consent is a separate PR3 step.

A replacement manager never inherits another payer's customer, invoices or card authority.
The original payer manages an existing purchase; a nominated replacement can initiate a future
subscription after the previous one has safely ended. Owners may request household cancellation
without viewing payment details. Household requests include the displayed subscription ID so a stale
screen cannot accidentally cancel a replacement purchase. Ordinary members receive Premium use without billing authority.

Former payers have a separate self-only purchase API. It exposes no household financial information,
provider customer identifiers or payment details, and authorizes only their own purchase records.
Historical household access remains the existing frozen snapshot; live household billing/report
endpoints require active membership. Changing ownership does not transfer a purchase.

## Lifecycle

- Pending/failed first payment: no paid access and no grace.
- Verified successful payment: access to the paid-through timestamp, exclusively.
- Failed renewal: one seven-day grace window anchored to the unpaid paid-through boundary. Retries
  cannot extend it; stale failures for a paid period are ignored.
- Cancellation request: durable intent, not provider confirmation. Continue existing access.
- Confirmed cancellation: retain paid access until the paid-through boundary.
- Full refund/revocation: stop subscription access immediately and record cancellation intent.
- Replacement purchase: retain history and retire the old current record only after access ends
  and provider cancellation is confirmed. Revocation alone must not permit duplicate renewals.
- Payer departure or household archive: persist cancellation intent in the same transaction as
  departure. Clear departed manager/nominee authority. Premium remains with the old household;
  it never follows the person into another household.

Provider synchronization must take the same household lock and verify provider event ordering.
These domain methods are not exposed as client-controlled payment/entitlement mutations.

## Deliberate PR boundary

The launch offer remains **US$9.90 per household per month**, with unlimited monthly receipt scans.
No subscription is created from browser input, no charge is made, and no provider API is called here.
Cancellation requests remain pending until the provider adapter in PR3 processes/confirms them.
Do not advertise that a real subscription has been canceled merely because intent was recorded.

Checkout attempts, durable verified webhook events, reconciliation, cancellation retries, portal
sessions and activation notifications are PR3 work. Hosted checkout must validate accepted manager
membership again under the household lock. No automatic trials are introduced. A paid subscription
projection may only be written from verified provider facts or controlled integration fixtures.

The UI/upgrade flows arrive in the later UI PR. The API contract is generated now for that work.
