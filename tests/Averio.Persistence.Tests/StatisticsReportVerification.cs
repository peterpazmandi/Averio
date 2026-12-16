using Averio.Application.Common.Exceptions;
using Averio.Application.Statistics.Reports;
using Averio.Application.Dashboard.GetDashboard;
using Averio.Application.Common.Abstractions;
using Averio.Domain.Recurring;
using Averio.Domain.Transactions;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

internal static class StatisticsReportVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture f)
    {
        await using var scope = provider.CreateAsyncScope();
        var reports = scope.ServiceProvider.GetRequiredService<StatisticsReports>();
        var ct = CancellationToken.None;
        var end = new DateOnly(2026, 9, 21);
        var household = await reports.OverviewAsync(f.HouseholdId, "EUR", false, end, ct);
        Check(!household.Premium && household.Trend.Count == 12 && household.Current.Expenses == "20"
            && household.Current.Income == "1000" && household.Previous.To == new DateOnly(2026, 8, 21), "Household snapshot");
        Check(household.Trend[^1].Categories.Single().Amount == "20", "Free trend includes category totals");
        var dashboard = await scope.ServiceProvider.GetRequiredService<GetDashboardHandler>().HandleAsync(f.HouseholdId, ct);
        var dashMonth = dashboard.CashFlow.Single(p => p.Currency == "EUR" && p.PeriodStart == new DateOnly(2026, 9, 1));
        Check(StatisticsReports.Money(dashMonth.IncomeAmount) == household.Current.Income
            && StatisticsReports.Money(dashMonth.ExpenseAmount) == household.Current.Expenses,
            "Dashboard and Statistics reconcile for the same scope and dates");
        var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
        await using (var transaction = await db.Database.BeginTransactionAsync(ct))
        {
            var aggregates = scope.ServiceProvider.GetRequiredService<ITransactionAggregateRepository>();
            await aggregates.ApplyDeltaAsync(f.HouseholdId, f.HouseholdAccountId, TransactionAggregateDimension.Account,
                f.HouseholdAccountId, "EUR", end.AddDays(1), TransactionKind.Expense, 50m, 1, ct);
            var withFuture = await scope.ServiceProvider.GetRequiredService<GetDashboardHandler>().HandleAsync(f.HouseholdId, ct);
            var current = withFuture.CashFlow.Single(p => p.Currency == "EUR" && p.PeriodStart == new DateOnly(2026, 9, 1));
            Check(current.TransactionCount == dashMonth.TransactionCount, "Dashboard excludes future-dated transaction counts");
            await transaction.RollbackAsync(ct);
        }
        var items = await reports.EntriesAsync(f.HouseholdId, "EUR", false, TestIds.Groceries, end, end, 0, ct);
        Check(items.Count == 2 && items.All(i => i.Item is "Milk" or "Bread"), "Only household receipt items");
        var mine = await reports.OverviewAsync(f.HouseholdId, "EUR", true, end, ct);
        Check(mine.Current.Expenses == "50", "Personal account scope");
        user.UserId = f.MemberUserId;
        try
        {
            var partner = await reports.OverviewAsync(f.HouseholdId, "EUR", true, end, ct);
            Check(partner.Current.Expenses == "0", "Another member's personal account stays private");
            var entries = await reports.EntriesAsync(f.HouseholdId, "EUR", true, TestIds.Groceries, end, end, 0, ct);
            Check(entries.Count == 0, "Private drilldown");
        }
        finally { user.UserId = f.OwnerUserId; }
        try
        {
            await reports.ReviewAsync(f.HouseholdId, "EUR", false, end, ct);
            throw new InvalidOperationException("Free household could read a premium review.");
        }
        catch (ForbiddenException) { }
        var entitlementClock = new EntitlementClock(DateTimeOffset.UtcNow);
        var entitlementOptions = new Averio.Application.Entitlements.HouseholdEntitlementOptions
        { PremiumHouseholds = { [f.HouseholdId] = entitlementClock.Now.AddHours(1) } };
        var entitlements = new Averio.Application.Entitlements.HouseholdEntitlements(entitlementOptions, new(), entitlementClock);
        var premium = ActivatorUtilities.CreateInstance<StatisticsReports>(scope.ServiceProvider,
            entitlements);
        var review = await premium.ReviewAsync(f.HouseholdId, "EUR", false, end, ct);
        Check(review.Typical.Expenses == "0", "Six-month baseline");
        var paidOverview = await premium.OverviewAsync(f.HouseholdId, "EUR", false, end, ct);
        Check(paidOverview.Premium && paidOverview.Capabilities!.Contains("receipts.unlimited")
            && paidOverview.PremiumUntil == entitlementClock.Now.AddHours(1), "Frontend access state matches server");
        user.UserId = f.MemberUserId;
        try
        {
            var privateReview = await premium.CompareAsync(f.HouseholdId, "EUR", true, end, end, ct);
            Check(privateReview.Expenses == "0", "Premium cannot reveal another member's private spending");
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE household_members SET left_at_utc = {entitlementClock.Now} WHERE id = {f.MemberId}");
            try
            {
                await premium.ReviewAsync(f.HouseholdId, "EUR", false, end, ct);
                throw new InvalidOperationException("Departed member retained paid report access.");
            }
            catch (NotFoundException) { }
            finally
            {
                await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE household_members SET left_at_utc = NULL WHERE id = {f.MemberId}");
            }
        }
        finally { user.UserId = f.OwnerUserId; }
        var comparison = await premium.CompareAsync(f.HouseholdId, "EUR", false, end, end, ct);
        Check(comparison.Expenses == household.Current.Expenses, "Same dates reconcile");
        var forecast = await premium.ForecastAsync(f.HouseholdId, "EUR", false, end, 30, ct);
        Check(forecast.All(a => a.Id != f.PrivateAccountId), "Forecast account selection");
        var rule = RecurringRule.Create(f.HouseholdId, f.OwnerMemberId, f.HouseholdAccountId, TestIds.Groceries,
            "Pending forecast", 10m, TransactionKind.Expense, TransactionVisibility.Household, RecurringFrequency.Daily,
            end.AddDays(-2), end.AddDays(1), false, DateTimeOffset.UtcNow);
        rule.Advance(DateTimeOffset.UtcNow);
        db.Set<RecurringRule>().Add(rule);
        await db.SaveChangesAsync(ct);
        try
        {
            forecast = await premium.ForecastAsync(f.HouseholdId, "EUR", false, end, 30, ct);
            var due = forecast.Single(a => a.Id == f.HouseholdAccountId).Entries
                .Where(e => e.Name == "Pending forecast").Select(e => e.Day).ToArray();
            Check(due.SequenceEqual(new[] { end.AddDays(-1), end, end.AddDays(1) }),
                "Forecast includes pending past and current occurrences, but not already resolved ones");
        }
        finally
        {
            db.Set<RecurringRule>().Remove(rule);
            await db.SaveChangesAsync(ct);
        }
        entitlementClock.Now = entitlementClock.Now.AddHours(1);
        Check(!(await premium.OverviewAsync(f.HouseholdId, "EUR", false, end, ct)).Premium, "Expiry updates Free overview");
        try
        {
            await premium.CompareAsync(f.HouseholdId, "EUR", false, end, end, ct);
            throw new InvalidOperationException("Expired Premium comparison allowed.");
        }
        catch (ForbiddenException) { }
        await premium.SetReminderAsync(f.HouseholdId, false, ct);
        Check(StatisticsReports.ComparableEnd(new DateOnly(2024, 3, 31), -1) == new DateOnly(2024, 2, 29), "Leap year comparison");
    }

    private sealed class EntitlementClock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }
    private static void Check(bool success, string message)
    {
        if (!success) throw new InvalidOperationException(message);
    }
}
