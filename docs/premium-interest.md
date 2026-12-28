# Premium beta operations

Apply migrations through `20261228090000_PremiumBetaLedger` before updating the API and Worker. Keep Stripe disabled. Use separate databases per environment and the same Billing environment on both processes. Examples use `sandbox`. Replace it with `production` only when operating on that environment.

## Review and approve

Any current member of an onboarded eligible household can request a trial at /app/premium. Everyone sees pending status. Only the requester and owner can withdraw it. An open checkout, unresolved subscription or existing Premium access blocks new requests. A request never grants access or registers willingness to pay.

Run this query privately with operator access. Do not publish IDs or put them in the frontend.

```sql
SELECT r.id AS request_id, r.household_id, r.requested_at
FROM premium_beta_requests r JOIN households h ON h.id = r.household_id
WHERE r.environment = 'sandbox' AND h.archived_at_utc IS NULL
  AND r.approved_at IS NULL AND r.withdrawn_at IS NULL AND r.declined_at IS NULL
ORDER BY r.requested_at;
```

Check for old configuration grants before approval. Prefer database approvals for all new requests. Use the exact request ID, not the household ID. Run as the migration owner or a restricted operator with function execution and underlying table permissions. No public approval endpoint exists.

```sql
SELECT approve_premium_beta('<request-uuid>'::uuid, 'sandbox');
```

The returned timestamp is the exclusive end of 30 days of household Premium. NULL means no grant was issued. Refresh the queue before taking further action. Repeating approval cannot extend access. The API and Worker evaluate access on the next read. Refresh the Premium page to see the expiry. No restart, charge, subscription or renewal occurs.

To decline a pending request or revoke an active trial, run only the relevant statement and verify one row changed.

```sql
UPDATE premium_beta_requests SET declined_at = now()
WHERE id = '<request-uuid>' AND environment = 'sandbox'
  AND approved_at IS NULL AND withdrawn_at IS NULL AND declined_at IS NULL;

UPDATE premium_beta_requests SET revoked_at = now()
WHERE id = '<request-uuid>' AND environment = 'sandbox'
  AND approved_at IS NOT NULL AND expires_at > now() AND revoked_at IS NULL;
```

Declined, withdrawn and expired requests remain in history. A fresh request has a new ID. Revocation removes only this grant. Existing configuration and paid access remain independent. Prior PR preview requests lacked environment and requester information. The migration preserves them in sandbox for owner review. Reconcile these against any manual configuration grants before approving. Old page visits cannot prove trial duration.

## Check the experience

1. Request access, reload, and confirm the same pending state from a second account. Withdraw, reapply, then approve using the new request ID.
2. Reload Premium to check access. Visit Statistics and use a Premium report. Verify another household remains Free.
3. After 336 hours of continuous membership overlapping one non-revoked database trial, open Premium. A qualifying expired trial still counts. Time before joining and gaps between trials do not count. The persistence suite tests this boundary with a fake clock.
4. Choose interest or No thanks at USD 9.90 per household per month. Reload and clear your response. Other members cannot see it. Leaving clears the answer.
5. Confirm that expiry restores Free access in the absence of another grant. In a separate enabled sandbox, check the normal payment setup.

## Measure demand

Run [the aggregate funnel](premium-beta-funnel.sql) in the intended environment. Share only aggregate counts. Each non-archived household with active members counts once. The conversion denominator is households shown the question. A recorded response also confirms exposure. A household with mixed responses counts as interested if any active member says yes. Silence and cleared responses are distinct from an explicit no. The result measures current stated interest, not revenue or permission to contact anyone.

The report flag records a successful review, comparison or forecast during a grant without saving report inputs, amounts or user identities. It excludes scans and other uninstrumented features. The question is available based on access duration to include people who only use those features. Page impressions are best effort and never control trial approval or survey eligibility. Historical exposures may exceed currently eligible households following departures or revocations.
