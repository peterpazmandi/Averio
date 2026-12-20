\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';

-- Fail closed when migrations or the table inventory change.
DO $guard$
DECLARE actual text[]; expected text[] := ARRAY[
      '__EFMigrationsHistory',
      'account_owners',
      'accounts',
      'activities',
      'activity_assignments',
      'billing_checkouts',
      'billing_webhooks',
      'categories',
      'category_pins',
      'data_protection_keys',
      'goal_activities',
      'goal_allocations',
      'goal_auto_allocation_rules',
      'goal_contributions',
      'goal_purchases',
      'goals',
      'household_billing_managers',
      'household_history',
      'household_invitations',
      'household_members',
      'household_subscriptions',
      'households',
      'icons',
      'import_batches',
      'item_refunds',
      'labels',
      'notification_email_digests',
      'notification_push_outbox',
      'personal_money_entries',
      'personal_money_wallets',
      'receipt_category_rules',
      'receipt_scans',
      'recurring_allowance_rules',
      'recurring_items',
      'recurring_labels',
      'recurring_occurrences',
      'recurring_reimbursement_rules',
      'recurring_rules',
      'reimbursement_claim_events',
      'reimbursement_claims',
      'reimbursement_payments',
      'saved_transaction_views',
      'transaction_aggregates',
      'transaction_items',
      'transaction_labels',
      'transactions',
      'transfers',
      'user_claims',
      'user_logins',
      'user_notifications',
      'user_passkeys',
      'user_tokens',
      'users',
      'web_push_subscriptions'
    ]::text[];
BEGIN
  SELECT array_agg(tablename ORDER BY tablename COLLATE "C")
    INTO actual FROM pg_catalog.pg_tables WHERE schemaname = 'public';
  SELECT array_agg(x ORDER BY x COLLATE "C") INTO expected FROM unnest(expected) AS x;
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Unexpected public table inventory; review reset script before use';
  END IF;
  IF (SELECT max("MigrationId") FROM public."__EFMigrationsHistory")
       IS DISTINCT FROM '20261218135910_StripeEndiveCheckoutContract' THEN
    RAISE EXCEPTION 'Unexpected migration version; review reset script before use';
  END IF;
END
$guard$;

TRUNCATE TABLE
    public.billing_checkouts,
    public.billing_webhooks,
    public.account_owners,
    public.accounts,
    public.activities,
    public.activity_assignments,
    public.category_pins,
    public.household_billing_managers,
    public.household_subscriptions,
    public.goal_activities,
    public.goal_allocations,
    public.goal_auto_allocation_rules,
    public.goal_contributions,
    public.goal_purchases,
    public.goals,
    public.household_history,
    public.household_invitations,
    public.household_members,
    public.import_batches,
    public.item_refunds,
    public.labels,
    public.notification_email_digests,
    public.notification_push_outbox,
    public.personal_money_entries,
    public.personal_money_wallets,
    public.receipt_category_rules,
    public.receipt_scans,
    public.recurring_allowance_rules,
    public.recurring_items,
    public.recurring_labels,
    public.recurring_occurrences,
    public.recurring_reimbursement_rules,
    public.recurring_rules,
    public.reimbursement_claim_events,
    public.reimbursement_claims,
    public.reimbursement_payments,
    public.saved_transaction_views,
    public.transaction_aggregates,
    public.transaction_items,
    public.transaction_labels,
    public.transactions,
    public.transfers,
    public.user_claims,
    public.user_logins,
    public.user_notifications,
    public.user_passkeys,
    public.user_tokens,
    public.users,
    public.web_push_subscriptions
RESTRICT;

-- Delete leaves first: PostgreSQL RESTRICT parent references are immediate.
DO $categories$
DECLARE removed integer;
BEGIN
  LOOP
    DELETE FROM public.categories AS category
    WHERE category.household_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.categories AS child
        WHERE child.parent_id = category.id
      );
    GET DIAGNOSTICS removed = ROW_COUNT;
    EXIT WHEN removed = 0;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.categories WHERE household_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Household categories have unresolved parent references';
  END IF;
END
$categories$;
DELETE FROM public.households;

SELECT
  (SELECT count(*) FROM public.users) AS users_remaining,
  (SELECT count(*) FROM public.households) AS households_remaining,
  (SELECT count(*) FROM public.categories WHERE household_id IS NOT NULL) AS household_categories_remaining,
  (SELECT count(*) FROM public.categories WHERE household_id IS NULL) AS global_categories,
  (SELECT count(*) FROM public.icons) AS icons,
  (SELECT count(*) FROM public."__EFMigrationsHistory") AS migrations;

\if :apply
COMMIT;
\echo 'Reset committed.'
\else
ROLLBACK;
\echo 'Preview rolled back; no changes committed.'
\endif
