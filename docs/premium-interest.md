# Premium beta and willingness to pay

Apply AddPremiumInterest and AddPremiumBetaRequests through the normal migration process before upgrading the API. Leave Stripe disabled. Neither migration grants access or registers interest.

## Process requests

Any active member of an onboarded Free household can request a temporary trial on /app/premium. Members see one shared pending status. The authenticated engagement endpoint handles premium_beta_requested under the household lock. Repeated requests preserve the original timestamp. No notification or automatic approval is sent.

An authorized operator can list requests in the appropriate environment with this read-only query. Keep IDs private. The suggested line expires 30 days from the query, so generate it close to approval.

```sql
SELECT id, premium_beta_requested_at,
       'Entitlements__PremiumHouseholds__' || id::text || '=' ||
       to_char((now() AT TIME ZONE 'UTC') + interval '30 days',
               'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS suggested_grant
FROM households
WHERE archived_at_utc IS NULL AND premium_beta_requested_at IS NOT NULL
ORDER BY premium_beta_requested_at;
```

Compare against the current grant list before approving. Add the chosen dated line to both API and Worker configuration and recreate those containers as described in [Premium entitlements](premium-entitlements.md). Avoid overlapping legacy grants. Never commit real IDs. Changing configuration is the only approval step. Do not extend an existing grant just because the request is still listed.

The database cannot see the running configuration directly. A request leaves the list when a member opens Premium with active access and the server verifies the premium_beta_viewed event. Until then an already approved ID may remain in the query. If the household never visits during the grant, check the operator's previous grants before deciding whether to offer another trial. After a confirmed visit and expiry the household may request access again.

## Check the experience

1. Open /app/premium with a completed Free household. Check the planned USD 9.90 monthly household price. Request access, reload and verify that another member sees the same pending status. Access remains Free.
2. Apply a temporary grant as above and reopen Premium. Verify the expiry, absence of the request button and removal from the query. A visit with no grant cannot start the timer.
3. On the first Premium page visit at least 14 days after the household's first verified beta visit and 14 days after the member joined, the member can register non-binding interest. The question also remains available after expiry. This measures time since first access was observed, not frequency of feature use. There is no email or automatic purchase.
4. To simulate elapsed time on a disposable local database, use a test membership at least 14 days old and backdate only that household's premium_beta_first_viewed_at by 14 days. The persistence suite uses a fake clock for the same boundary.
5. Register interest, reload and withdraw. Neither action changes access. A second member should see only their own choice. With checkout enabled in a separate sandbox the usual payment setup remains available and an earlier opt-in can still be withdrawn.

The authenticated billing engagement endpoint accepts premium_interest and premium_interest_withdrawn as explicit choices. They set or clear a timestamp on the current membership under the household lock. Views and previews never set it. The billing summary exposes only the caller's boolean. Leaving clears the choice.

## Measure current demand

An authorized operator can run this read-only query on the intended production database. Share only the resulting count.

```sql
SELECT count(DISTINCT m.household_id) AS interested_households
FROM household_members AS m
JOIN households AS h ON h.id = m.household_id
WHERE m.premium_interest_at IS NOT NULL
  AND m.left_at_utc IS NULL
  AND h.archived_at_utc IS NULL;
```

Two members opting in count once. Withdrawing the last active choice removes the household. This measures stated willingness at the proposed price, including beta users, without identifying people. It is neither a sales forecast nor consent to contact or charge anyone. Reassess existing choices before changing the offer.
