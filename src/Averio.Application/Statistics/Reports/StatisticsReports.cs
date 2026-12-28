using System.Globalization;
using Averio.Application.Entitlements;
using Averio.Application.Accounts.Common;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Domain.Accounts;
using Averio.Domain.Common;
using Averio.Domain.Households;
using Averio.Application.Transfers;
using Averio.Application.Goals;

namespace Averio.Application.Statistics.Reports;

public sealed record StatisticsContext(Guid HouseholdId, Guid MemberId, CurrencyCode Currency, bool Personal);
public sealed record StatisticsAmount(DateOnly Day, Guid? CategoryId, string? SystemKey, string Name, string Icon,
    decimal Income, decimal Expense, decimal Contribution);
public sealed record StatisticsCategory(Guid? Id, string? SystemKey, string Name, string Icon, string Amount);
public sealed record StatisticsTotals(DateOnly From, DateOnly To, string Income, string Expenses, string Contributions,
    IReadOnlyList<StatisticsCategory> Categories);
public sealed record StatisticsGoal(Guid AccountId, string Name, string? Target, string? Balance, string Contributions,
    DateTimeOffset Version, bool CanEdit, DateOnly? TargetDate = null, string? Remaining = null,
    string? MonthlyRequired = null, string? LinkedContributions = null);
public sealed record StatisticsRecovery(Guid TransactionId, string Description, string Paid, string Received, string Outstanding);
public sealed record StatisticsWallet(string Opening, string Granted, string Used, string Closing);
public sealed record StatisticsOverview(bool Premium, bool ReviewReminder, StatisticsTotals Current, StatisticsTotals Previous,
    IReadOnlyList<StatisticsTotals> Trend, IReadOnlyList<StatisticsGoal> Goals, string Received, string Outstanding, StatisticsWallet? Wallet,
    IReadOnlyList<string>? Capabilities = null, DateTimeOffset? PremiumUntil = null);
public sealed record StatisticsReview(StatisticsTotals Typical, IReadOnlyList<StatisticsRecovery> Recoveries);
public sealed record StatisticsEntry(Guid TransactionId, DateOnly Day, string Transaction, string Item, string Amount);
public sealed record ForecastEntry(DateOnly Day, string Name, string Amount);
public sealed record ForecastAccount(Guid Id, string Name, string Balance, IReadOnlyList<ForecastEntry> Entries);

public interface IStatisticsReportReader
{
    Task<List<StatisticsAmount>> ReadAsync(StatisticsContext scope, DateOnly from, DateOnly to, CancellationToken ct);
    Task<List<StatisticsGoal>> GoalsAsync(StatisticsContext scope, HouseholdMember member, DateOnly from, DateOnly to, CancellationToken ct,
        bool allVisible = false);
    Task<List<StatisticsRecovery>> RecoveriesAsync(StatisticsContext scope, DateOnly from, DateOnly to, CancellationToken ct);
    Task<StatisticsWallet?> WalletAsync(StatisticsContext scope, DateOnly from, DateOnly to, CancellationToken ct);
    Task<List<StatisticsEntry>> EntriesAsync(StatisticsContext scope, Guid category, DateOnly from, DateOnly to, int offset, CancellationToken ct);
    Task<List<ForecastAccount>> ForecastAsync(StatisticsContext scope, DateOnly asOf, int days, CancellationToken ct);
}

public sealed class StatisticsReports(ICurrentUser actor, IHouseholdRepository households, IStatisticsReportReader reader,
    IHouseholdEntitlements entitlements, IAccountRepository accounts, IUnitOfWork unit, TimeProvider clock,
    ITransferRepository transfers, IGoalRepository goals, IAccountChangeRepository? changes = null,
    Averio.Application.Billing.IPremiumBeta? beta = null)
{
    public static string Money(decimal amount) => amount.ToString("0.####", CultureInfo.InvariantCulture);
    public static decimal? MonthlyRequired(decimal remaining, DateOnly? targetDate, DateOnly today)
    {
        if (remaining <= 0m) return 0m;
        if (targetDate is not { } due || due < today) return null;
        var months = (due.Year - today.Year) * 12 + due.Month - today.Month + 1;
        return decimal.Ceiling(remaining / months * 10000m) / 10000m;
    }
    private async Task<Household> HouseholdAsync(Guid id, CancellationToken ct)
    {
        var user = actor.UserId ?? throw new AuthenticationFailedException();
        return await households.GetByIdForUserAsync(id, user, ct) ?? throw new NotFoundException("household", id);
    }
    private async Task<(StatisticsContext Scope, HouseholdMember Member)> ScopeAsync(Guid id, string currency, bool personal, string? capability, CancellationToken ct)
    {
        var household = await HouseholdAsync(id, ct);
        if (!CurrencyCode.IsSupported(currency)) throw new BusinessRuleException("unsupported_currency", "Validation_CurrencyInvalid");
        var member = household.Members.Single(m => m.UserId == actor.UserId && m.LeftAtUtc == null);
        if (capability is not null && !(await entitlements.GetAsync(id, ct)).Allows(capability)) throw new ForbiddenException();
        return (new(id, member.Id, CurrencyCode.From(currency), personal), member);
    }
    private static void Range(DateOnly from, DateOnly to)
    {
        if (from.Year < 2 || to.Year > 9998 || from > to || to.DayNumber - from.DayNumber > 1096)
            throw new BusinessRuleException("invalid_report_range", "Validation_CashFlowDateRangeInvalid");
    }
    public static StatisticsTotals Total(IEnumerable<StatisticsAmount> rows, DateOnly from, DateOnly to, int divisor = 1)
    {
        var period = rows.Where(x => x.Day >= from && x.Day <= to).ToList();
        var categories = period.Where(x => x.Expense != 0).GroupBy(x => x.CategoryId)
            .Select(g => new StatisticsCategory(g.Key, g.First().SystemKey, g.First().Name, g.First().Icon, Money(g.Sum(x => x.Expense) / divisor)))
            .ToList();
        return new(from, to, Money(period.Sum(x => x.Income) / divisor), Money(period.Sum(x => x.Expense) / divisor),
            Money(period.Sum(x => x.Contribution) / divisor), categories);
    }
    private static DateOnly Start(DateOnly date) => new(date.Year, date.Month, 1);
    public static DateOnly ComparableEnd(DateOnly end, int offset)
    {
        var start = Start(end).AddMonths(offset);
        var length = DateTime.DaysInMonth(start.Year, start.Month);
        return start.AddDays((end.Day == DateTime.DaysInMonth(end.Year, end.Month) ? length : Math.Min(end.Day, length)) - 1);
    }
    public static StatisticsTotals Typical(IEnumerable<StatisticsAmount> rows, DateOnly to)
    {
        var start = Start(to);
        var partialMonth = to.Day < DateTime.DaysInMonth(to.Year, to.Month);
        var comparable = Enumerable.Range(-6, 6).SelectMany(n =>
        {
            var monthStart = start.AddMonths(n);
            var days = DateTime.DaysInMonth(monthStart.Year, monthStart.Month);
            var monthEnd = monthStart.AddDays((partialMonth ? Math.Min(to.Day, days) : days) - 1);
            return rows.Where(r => r.Day >= monthStart && r.Day <= monthEnd);
        });
        return Total(comparable, start.AddMonths(-6), start.AddDays(-1), 6);
    }
    public async Task<StatisticsOverview> OverviewAsync(Guid id, string currency, bool personal, DateOnly to, CancellationToken ct)
    {
        Range(to, to);
        var (scope, member) = await ScopeAsync(id, currency, personal, null, ct);
        var start = Start(to);
        var rows = await reader.ReadAsync(scope, start.AddMonths(-11), to, ct);
        var trend = Enumerable.Range(-11, 12).Select(n => {
            var first = start.AddMonths(n);
            return Total(rows, first, n == 0 ? to : first.AddMonths(1).AddDays(-1));
        }).ToList();
        var recoveries = await reader.RecoveriesAsync(scope, start, to, ct);
        var access = (await entitlements.GetAsync(id, ct));
        return new(access.Premium, member.ReviewReminderEnabledAt.HasValue, Total(rows, start, to),
            Total(rows, start.AddMonths(-1), ComparableEnd(to, -1)), trend,
            await reader.GoalsAsync(scope, member, start, to, ct),
            Money(recoveries.Sum(r => decimal.Parse(r.Received, CultureInfo.InvariantCulture))),
            Money(recoveries.Sum(r => decimal.Parse(r.Outstanding, CultureInfo.InvariantCulture))),
            personal ? await reader.WalletAsync(scope, start, to, ct) : null, access.Capabilities, access.PremiumUntil);
    }
    public async Task<StatisticsReview> ReviewAsync(Guid id, string currency, bool personal, DateOnly to, CancellationToken ct)
    {
        Range(to, to);
        var (scope, _) = await ScopeAsync(id, currency, personal, HouseholdCapabilities.Review, ct);
        var start = Start(to);
        var baselineStart = start.AddMonths(-6);
        var baselineEnd = start.AddDays(-1);
        var rows = await reader.ReadAsync(scope, baselineStart, baselineEnd, ct);
        var recoveries = await reader.RecoveriesAsync(scope, start, to, ct);
        if (beta is not null) await beta.ReportUsedAsync(id, ct);
        return new(Typical(rows, to), recoveries);
    }
    public async Task<StatisticsTotals> CompareAsync(Guid id, string currency, bool personal, DateOnly from, DateOnly to, CancellationToken ct)
    {
        Range(from, to);
        var (scope, _) = await ScopeAsync(id, currency, personal, HouseholdCapabilities.Compare, ct);
        var totals = Total(await reader.ReadAsync(scope, from, to, ct), from, to);
        if (beta is not null) await beta.ReportUsedAsync(id, ct);
        return totals;
    }
    public async Task<List<StatisticsEntry>> EntriesAsync(Guid id, string currency, bool personal, Guid category, DateOnly from, DateOnly to, int offset, CancellationToken ct)
    {
        Range(from, to);
        var (scope, _) = await ScopeAsync(id, currency, personal, null, ct);
        return await reader.EntriesAsync(scope, category, from, to, Math.Max(0, offset), ct);
    }
    public async Task<List<ForecastAccount>> ForecastAsync(Guid id, string currency, bool personal, DateOnly asOf, int days, CancellationToken ct)
    {
        Range(asOf, asOf);
        if (days is not (30 or 60 or 90)) throw new BusinessRuleException("invalid_forecast_range", "Validation_CashFlowDateRangeInvalid");
        var (scope, _) = await ScopeAsync(id, currency, personal, HouseholdCapabilities.Forecast, ct);
        var forecast = await reader.ForecastAsync(scope, asOf, days, ct);
        if (beta is not null) await beta.ReportUsedAsync(id, ct);
        return forecast;
    }
    public async Task SetReminderAsync(Guid id, bool enabled, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await ScopeAsync(id, "EUR", false, enabled ? HouseholdCapabilities.ReviewReminder : null, ct);
        member.SetReviewReminder(enabled, clock.GetUtcNow());
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task<List<StatisticsGoal>> GoalsAsync(Guid id, string currency, bool personal, DateOnly to, CancellationToken ct)
    {
        Range(to, to);
        var (scope, member) = await ScopeAsync(id, currency, personal, null, ct);
        return await reader.GoalsAsync(scope, member, Start(to), to, ct, true);
    }

    public async Task SetGoalAsync(Guid id, Guid accountId, decimal? target, DateTimeOffset version, CancellationToken ct,
        DateOnly? targetDate = null, bool targetDateSpecified = false)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var household = await HouseholdAsync(id, ct);
        var member = household.Members.Single(m => m.UserId == actor.UserId && m.LeftAtUtc == null);
        var account = await accounts.GetVisibleByIdAsync(id, member.Id, accountId, ct) ?? throw new NotFoundException("account", accountId);
        if (!AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        if (account.Status != AccountStatus.Active || account.Type != AccountType.Savings || account.UpdatedAt != version)
            throw new ConflictException("account_changed", "Error_AccountChanged");
        if (target is <= 0m) throw new BusinessRuleException("invalid_savings_target", "Validation_TransactionAmountInvalid");
        var dateToSave = target is null ? null : targetDateSpecified ? targetDate : targetDate ?? account.SavingsTargetDate;
        if (dateToSave is { } date && date == default || target is null && targetDate is not null)
            throw new BusinessRuleException("invalid_goal_date", "Error_GoalDateInvalid");
        var beforeTarget = account.SavingsTarget;
        var beforeDate = account.SavingsTargetDate;
        var now = clock.GetUtcNow();
        account.SetSavingsTarget(target, now, dateToSave);
        void Record(string field, string? before, string? after)
        {
            if (before != after) changes?.Add(AccountChange.Record(id, accountId, member.Id,
                "Details", field, before, after, 0m, DateOnly.FromDateTime(now.UtcDateTime), now));
        }
        Record("SavingsTarget", beforeTarget is null ? null : Money(beforeTarget.Value), target is null ? null : Money(target.Value));
        Record("SavingsTargetDate", beforeDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), dateToSave?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task SetContributionAsync(Guid id, Guid accountId, Guid transferId,
        DateTimeOffset expectedVersion, bool linked, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var household = await HouseholdAsync(id, ct);
        var member = household.Members.Single(m => m.UserId == actor.UserId && m.LeftAtUtc == null);
        await goals.LockTransferAsync(id, transferId, ct);
        var transfer = await transfers.GetForUpdateAsync(id, member.Id, transferId, ct)
            ?? throw new NotFoundException("transfer", transferId);
        var locked = await transfers.GetLockedAccountsAsync(id, transfer.SourceAccountId, transfer.DestinationAccountId, ct);
        var account = locked.SingleOrDefault(a => a.Id == accountId
            && (a.Visibility == AccountVisibility.Household || a.Owners.Any(o => o.HouseholdMemberId == member.Id)))
            ?? throw new NotFoundException("account", accountId);
        if (!AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        if (transfer.DestinationAccountId != accountId || transfer.VoidedAt is not null)
            throw new BusinessRuleException("invalid_goal_transfer", "Error_GoalTransferInvalid");
        if (transfer.UpdatedAt != expectedVersion)
            throw new ConflictException("transfer_changed", "Error_TransferChanged");
        if (linked && (account.Status != AccountStatus.Active || account.Type != AccountType.Savings
            || account.SavingsTarget is null || transfer.GoalAccountId is not null
            || await goals.GetContributionAsync(transferId, ct) is not null)
            || !linked && transfer.GoalAccountId != accountId)
            throw new ConflictException("goal_contribution_changed", "Error_TransferChanged");
        transfer.SetGoalAccount(linked ? accountId : null, clock.GetUtcNow());
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }
}

