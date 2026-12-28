-- Choose the environment used by this database. Run with read-only operator access.
WITH trials AS (
    SELECT r.*,
           EXISTS (
               SELECT 1 FROM household_members m
               WHERE m.household_id = r.household_id AND m.left_at_utc IS NULL
                 AND r.approved_at IS NOT NULL AND r.revoked_at IS NULL
                 AND greatest(m.joined_at_utc, r.approved_at) + interval '336 hours'
                     <= least(r.expires_at, now())
           ) AS eligible
    FROM premium_beta_requests r
    JOIN households h ON h.id = r.household_id
    WHERE h.archived_at_utc IS NULL AND r.environment = 'sandbox'
), cohort AS (
    SELECT household_id,
           bool_or(approved_at IS NOT NULL) AS approved,
           bool_or(report_used) AS used_reports,
           bool_or(eligible) AS eligible,
           bool_or(question_shown) AS shown,
           max(requested_at) >= min(expires_at) AS reapplied
    FROM trials GROUP BY household_id
), responses AS (
    SELECT household_id, bool_or(premium_interest_at IS NOT NULL) AS yes,
           bool_or(premium_interest_declined_at IS NOT NULL) AS declined
    FROM household_members WHERE left_at_utc IS NULL GROUP BY household_id
)
SELECT count(*) AS requested,
       count(*) FILTER (WHERE approved) AS approved,
       count(*) FILTER (WHERE used_reports) AS used_premium_reports,
       count(*) FILTER (WHERE eligible) AS completed_overlap,
       count(*) FILTER (WHERE shown) AS shown,
       count(*) FILTER (WHERE shown AND yes) AS interested,
       count(*) FILTER (WHERE shown AND declined AND NOT yes) AS no_without_yes,
       count(*) FILTER (WHERE shown AND NOT yes AND NOT declined) AS no_current_response,
       count(*) FILTER (WHERE reapplied) AS requested_again,
       round(100.0 * count(*) FILTER (WHERE shown AND yes) /
             nullif(count(*) FILTER (WHERE shown), 0), 1) AS interested_pct_of_shown
FROM cohort JOIN responses USING (household_id);
