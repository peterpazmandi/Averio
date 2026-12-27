# Premium interest

Apply AddPremiumInterest through the normal migration process before upgrading the API. Existing memberships start with no interest. Leave Stripe disabled.

With a completed household, open Premium from the app. Check the planned USD 9.90 monthly household price, register interest, reload and withdraw. Repeat with a free beta grant. Neither action changes access. A second member should see only their own choice. With checkout enabled in a separate sandbox the usual payment setup remains available and an earlier opt-in can still be withdrawn.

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
