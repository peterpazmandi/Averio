using Averio.Application.Common.Exceptions;
using Averio.Application.Statistics.Reports;
using Averio.Application.Dashboard.GetDashboard;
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
        var premium = ActivatorUtilities.CreateInstance<StatisticsReports>(scope.ServiceProvider,
            new StatisticsBetaPlans(new HashSet<Guid> { f.HouseholdId }));
        var review = await premium.ReviewAsync(f.HouseholdId, "EUR", false, end, ct);
        Check(review.Typical.Expenses == "0", "Six-month baseline");
        var comparison = await premium.CompareAsync(f.HouseholdId, "EUR", false, end, end, ct);
        Check(comparison.Expenses == household.Current.Expenses, "Same dates reconcile");
        var forecast = await premium.ForecastAsync(f.HouseholdId, "EUR", false, end, 30, ct);
        Check(forecast.All(a => a.Id != f.PrivateAccountId), "Forecast account selection");
        Check(StatisticsReports.ComparableEnd(new DateOnly(2024, 3, 31), -1) == new DateOnly(2024, 2, 29), "Leap year comparison");
    }

    private static void Check(bool success, string message)
    {
        if (!success) throw new InvalidOperationException(message);
    }
}
