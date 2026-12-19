-- Operator-only, read-only report. Household IDs are private operational data.
-- Edit the UTC interval/environment in params before running against the intended database.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
WITH params AS (
    SELECT date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS start_at,
           (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC' AS end_at,
           'sandbox'::text AS environment
), scans AS (
    SELECT r.household_id, count(*) AS uploads, sum(r.attempts) AS processing_attempts,
           count(*) FILTER (WHERE r.status IN ('Ready', 'Posted')
               OR (r.status = 'Discarded' AND r.attempts > 0 AND r.failure_code IS NULL)) AS successful_scans,
           count(*) FILTER (WHERE r.status = 'Failed') AS failed_scans
    FROM receipt_scans r CROSS JOIN params p
    WHERE r.created_at >= p.start_at AND r.created_at < p.end_at
    GROUP BY r.household_id
)
SELECT s.household_id, coalesce(b.status, 'No subscription') AS subscription_status,
       b.paid_through, b.cancellation_requested_at IS NOT NULL AS cancellation_requested,
       s.uploads, s.successful_scans, s.failed_scans, s.processing_attempts,
       round(s.processing_attempts::numeric / nullif(s.successful_scans, 0), 2) AS attempts_per_success
FROM scans s CROSS JOIN params p
LEFT JOIN household_subscriptions b ON b.household_id = s.household_id AND b.is_current AND b.environment = p.environment
ORDER BY s.processing_attempts DESC, s.household_id;

-- Exact stored checkout/purchase cohort counts; independent of process restarts and metric collectors.
WITH params AS (
    SELECT date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS start_at,
           (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC' AS end_at,
           'sandbox'::text AS environment
)
SELECT p.environment,
       (SELECT count(*) FROM billing_checkouts c WHERE c.environment = p.environment AND c.created_at >= p.start_at AND c.created_at < p.end_at) AS checkout_attempts,
       (SELECT count(*) FROM household_subscriptions b WHERE b.environment = p.environment AND b.created_at >= p.start_at AND b.created_at < p.end_at AND b.paid_through IS NOT NULL) AS purchases_ever_paid,
       (SELECT count(*) FROM household_subscriptions b WHERE b.environment = p.environment AND b.created_at >= p.start_at AND b.created_at < p.end_at AND b.cancellation_requested_at IS NOT NULL) AS purchases_with_cancellation_intent
FROM params p;
ROLLBACK;
