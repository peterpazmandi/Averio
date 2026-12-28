using Averio.Application.Billing;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Billing;

// The operator function and ledger share the migration's PostgreSQL constraints.
// All application writes are parametrized and scoped to the current billing environment.
internal sealed class PremiumBeta(AverioDbContext db, BillingOptions options, TimeProvider clock) : IPremiumBeta
{
    public Task<BetaHistory> HistoryAsync(Guid household, DateTimeOffset joinedAt, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        return db.Database.SqlQuery<BetaHistory>($"""
            SELECT p.id AS "PendingId", p.requester_id AS "RequesterId",
                (SELECT id FROM premium_beta_requests
                 WHERE household_id = {household} AND environment = {options.Environment}
                   AND approved_at IS NOT NULL AND revoked_at IS NULL
                   AND greatest(approved_at, {joinedAt}) + interval '336 hours' <= least(expires_at, {now})
                 ORDER BY approved_at DESC LIMIT 1) AS "EligibleGrantId"
            FROM (SELECT 1) anchor LEFT JOIN premium_beta_requests p
              ON p.household_id = {household} AND p.environment = {options.Environment}
              AND p.approved_at IS NULL AND p.withdrawn_at IS NULL AND p.declined_at IS NULL
            """).SingleAsync(ct);
    }

    public Task RequestAsync(Guid household, Guid member, CancellationToken ct)
        => db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO premium_beta_requests(household_id, requester_id, environment, requested_at)
            VALUES ({household}, {member}, {options.Environment}, {clock.GetUtcNow()})
            """, ct);

    public async Task<bool> WithdrawAsync(Guid household, Guid request, CancellationToken ct)
        => await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE premium_beta_requests SET withdrawn_at = {clock.GetUtcNow()}
            WHERE id = {request} AND household_id = {household} AND environment = {options.Environment}
              AND approved_at IS NULL AND withdrawn_at IS NULL AND declined_at IS NULL
            """, ct) == 1;

    public Task MarkShownAsync(Guid household, Guid grant, CancellationToken ct)
        => db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE premium_beta_requests SET question_shown = true
            WHERE id = {grant} AND household_id = {household} AND environment = {options.Environment}
              AND approved_at IS NOT NULL AND revoked_at IS NULL AND NOT question_shown
            """, ct);

    public Task ReportUsedAsync(Guid household, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        return db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE premium_beta_requests SET report_used = true
            WHERE household_id = {household} AND environment = {options.Environment}
              AND approved_at <= {now} AND expires_at > {now} AND revoked_at IS NULL AND NOT report_used
            """, ct);
    }

    internal static Task<DateTimeOffset?> ActiveUntilAsync(AverioDbContext db, Guid household,
        string environment, DateTimeOffset now, CancellationToken ct)
        => db.Database.SqlQuery<DateTimeOffset?>($"""
            SELECT max(expires_at) AS "Value" FROM premium_beta_requests
            WHERE household_id = {household} AND environment = {environment}
              AND approved_at <= {now} AND expires_at > {now} AND revoked_at IS NULL
            """).SingleAsync(ct);
}
