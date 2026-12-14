using Averio.Application.Accounts.Common;
using Averio.Application.Common.Abstractions;
using Averio.Application.Statistics.Reports;
using Averio.Domain.Accounts;
using Averio.Domain.Households;
using Averio.Domain.PersonalMoney;
using Averio.Domain.Recurring;
using Averio.Domain.Transactions;
using Microsoft.EntityFrameworkCore;
using static Averio.Application.Statistics.Reports.StatisticsReports;

namespace Averio.Infrastructure.Persistence.Repositories;

internal sealed class StatisticsReportReader(AverioDbContext db, IAccountBalanceReader balances) : IStatisticsReportReader
{
    private IQueryable<Account> Accounts(StatisticsContext scope)
    {
        var query = db.Accounts.AsNoTracking().Where(a => a.HouseholdId == scope.HouseholdId);
        return scope.Personal
            ? query.Where(a => a.Scope == AccountScope.Personal && a.Owners.Any(o => o.HouseholdMemberId == scope.MemberId))
            : query.Where(a => a.Visibility == AccountVisibility.Household && a.IncludeInHouseholdReports);
    }

    private IQueryable<Transaction> Transactions(StatisticsContext scope)
    {
        var accounts = Accounts(scope).Where(a => a.Currency == scope.Currency);
        return db.VisibleTransactions(scope.HouseholdId, scope.MemberId).AsNoTracking()
            .Where(t => accounts.Any(a => a.Id == t.AccountId) && t.Status == TransactionStatus.Posted
                && (scope.Personal || t.Visibility == TransactionVisibility.Household));
    }

    public async Task<List<StatisticsAmount>> ReadAsync(StatisticsContext scope, DateOnly from, DateOnly to, CancellationToken ct)
    {
        var transactions = Transactions(scope).Where(t => t.OccurredOn >= from && t.OccurredOn <= to);
        // Item refunds reduce the stored expense. Restore the original paid amount here because
        // cash flow also records the incoming refund on its actual receipt date.
        var expenses = await (from t in transactions.Where(t => t.Kind == TransactionKind.Expense)
            from item in t.Items
            join category in db.Categories on item.CategoryId equals category.Id
            group item by new { t.OccurredOn, category.Id, category.SystemKey, category.Name, category.Icon } into g
            select new StatisticsAmount(g.Key.OccurredOn, g.Key.Id, g.Key.SystemKey, g.Key.Name ?? "", g.Key.Icon,
                0m, g.Sum(i => i.Amount + i.RefundedAmount), 0m)).ToListAsync(ct);
        expenses.AddRange(await transactions.Where(t => t.Kind != TransactionKind.Expense).GroupBy(t => t.OccurredOn)
            .Select(g => new StatisticsAmount(g.Key, null, null, "", "", g.Sum(t => t.Amount), 0m, 0m)).ToListAsync(ct));

        // Compare account membership across all currencies, then value only the visible side of the transfer.
        var included = Accounts(scope);
        var selected = included.Where(a => a.Currency == scope.Currency);
        var transfers = db.Transfers.AsNoTracking().Where(t => t.HouseholdId == scope.HouseholdId && t.VoidedAt == null
            && t.OccurredOn >= from && t.OccurredOn <= to);
        expenses.AddRange(await transfers.Where(t => selected.Any(a => a.Id == t.SourceAccountId)
            && !included.Any(a => a.Id == t.DestinationAccountId)
            && !db.GoalContributions.Any(c => c.TransferId == t.Id)
            && (t.GoalAccountId == null || !db.Accounts.Any(a => a.Id == t.GoalAccountId && a.SavingsTarget != null)))
            .GroupBy(t => t.OccurredOn)
            .Select(g => new StatisticsAmount(g.Key, null, null, "", "", 0m, g.Sum(t => t.SentAmount), 0m)).ToListAsync(ct));
        expenses.AddRange(await transfers.Where(t => selected.Any(a => a.Id == t.DestinationAccountId)
            && !included.Any(a => a.Id == t.SourceAccountId)).GroupBy(t => t.OccurredOn)
            .Select(g => new StatisticsAmount(g.Key, null, null, "", "", g.Sum(t => t.ReceivedAmount), 0m, 0m)).ToListAsync(ct));
        expenses.AddRange(await transfers.Where(t => selected.Any(a => a.Id == t.DestinationAccountId && a.SavingsTarget != null)
            && !included.Any(a => a.Id == t.SourceAccountId && a.SavingsTarget != null)).GroupBy(t => t.OccurredOn)
            .Select(g => new StatisticsAmount(g.Key, null, null, "", "", 0m, 0m, g.Sum(t => t.ReceivedAmount))).ToListAsync(ct));
        return expenses;
    }

    public async Task<List<StatisticsGoal>> GoalsAsync(StatisticsContext scope, HouseholdMember member, DateOnly from, DateOnly to, CancellationToken ct,
        bool allVisible = false)
    {
        var accounts = allVisible
            ? db.Accounts.AsNoTracking().Where(a => a.HouseholdId == scope.HouseholdId &&
                (scope.Personal
                    ? a.Visibility == AccountVisibility.Private && a.Owners.Any(o => o.HouseholdMemberId == scope.MemberId)
                    : a.Visibility == AccountVisibility.Household))
            : Accounts(scope);
        var savings = await accounts.Where(a => a.Currency == scope.Currency && a.Type == AccountType.Savings)
            .Include(a => a.Owners).OrderBy(a => a.Name).ThenBy(a => a.Id).ToListAsync(ct);
        var ids = savings.Where(a => a.SavingsTarget != null).Select(a => a.Id).ToArray();
        var values = await balances.GetCurrentBalancesAsync(scope.HouseholdId, scope.MemberId, ids, to, ct);
        var contributions = await db.Transfers.Where(t => t.HouseholdId == scope.HouseholdId && t.VoidedAt == null
            && ids.Contains(t.DestinationAccountId) && t.OccurredOn >= from && t.OccurredOn <= to
            && !accounts.Any(a => a.Id == t.SourceAccountId && a.SavingsTarget != null))
            .GroupBy(t => t.DestinationAccountId).Select(g => new { g.Key, Amount = g.Sum(t => t.ReceivedAmount) }).ToDictionaryAsync(x => x.Key, x => x.Amount, ct);
        var linked = await db.Transfers.AsNoTracking().Where(t => t.HouseholdId == scope.HouseholdId
            && t.VoidedAt == null && t.OccurredOn <= to && t.GoalAccountId != null && ids.Contains(t.GoalAccountId.Value)
            && db.Accounts.Any(source => source.HouseholdId == scope.HouseholdId && source.Id == t.SourceAccountId
                && (source.Visibility == AccountVisibility.Household
                    || source.Owners.Any(owner => owner.HouseholdMemberId == scope.MemberId))))
            .GroupBy(t => t.GoalAccountId!.Value)
            .Select(g => new { g.Key, Amount = g.Sum(t => t.ReceivedAmount) })
            .ToDictionaryAsync(x => x.Key, x => x.Amount, ct);
        return savings.Select(a =>
        {
            var balance = a.BalanceAnchorDate <= to && values.TryGetValue(a.Id, out var value) ? value : (decimal?)null;
            var remaining = a.SavingsTarget is { } target && balance is { } saved ? Math.Max(0m, target - Math.Max(0m, saved)) : (decimal?)null;
            var monthly = remaining is { } amount && a.SavingsTargetDate is not null
                ? MonthlyRequired(amount, a.SavingsTargetDate, to) : (decimal?)null;
            return new StatisticsGoal(a.Id, a.Name, a.SavingsTarget is { } goal ? Money(goal) : null,
                balance is { } current ? Money(current) : null,
                Money(contributions.GetValueOrDefault(a.Id)), a.UpdatedAt,
                a.Status == AccountStatus.Active && AccountAccess.CanModify(a, member), a.SavingsTargetDate,
                remaining is { } left ? Money(left) : null, monthly is { } pace ? Money(pace) : null,
                Money(linked.GetValueOrDefault(a.Id)));
        }).ToList();
    }

    public async Task<List<StatisticsRecovery>> RecoveriesAsync(StatisticsContext scope, DateOnly from, DateOnly to, CancellationToken ct)
    {
        var sources = Transactions(scope).Where(t => t.Kind == TransactionKind.Expense && t.OccurredOn >= from && t.OccurredOn <= to);
        var visible = db.VisibleTransactions(scope.HouseholdId, scope.MemberId);
        var refunds = db.Set<ItemRefund>().Where(r => r.HouseholdId == scope.HouseholdId && r.CancelledAt == null
            && visible.Any(t => t.Id == r.CreditTransactionId));
        var claims = ReimbursementRepository.Visible(db, scope.HouseholdId, scope.MemberId);
        var result = await (from t in sources
            where refunds.Any(r => r.TransactionId == t.Id) || claims.Any(c => c.TransactionId == t.Id)
            let refunded = refunds.Where(r => r.TransactionId == t.Id).Sum(r => (decimal?)r.Amount) ?? 0m
            let paid = claims.Where(c => c.TransactionId == t.Id).SelectMany(c => c.Payments).Where(p => p.UnlinkedAt == null).Sum(p => (decimal?)p.Amount) ?? 0m
            let expected = claims.Where(c => c.TransactionId == t.Id && (c.Status == ReimbursementStatus.Submitted
                || c.Status == ReimbursementStatus.PartiallyReceived || c.Status == ReimbursementStatus.Received)).Sum(c => (decimal?)c.PotentialAmount) ?? 0m
            orderby t.OccurredOn descending, t.Id
            select new { t.Id, t.Description, Gross = t.Amount + t.Items.Sum(i => i.RefundedAmount), Recovered = refunded + paid,
                Outstanding = expected > paid ? expected - paid : 0m }).ToListAsync(ct);
        return result.Select(r => new StatisticsRecovery(r.Id, r.Description, Money(r.Gross), Money(r.Recovered), Money(r.Outstanding))).ToList();
    }

    public async Task<StatisticsWallet?> WalletAsync(StatisticsContext scope, DateOnly from, DateOnly to, CancellationToken ct)
    {
        var wallet = db.PersonalMoneyWallets.Where(w => w.HouseholdId == scope.HouseholdId
            && w.HouseholdMemberId == scope.MemberId && w.Currency == scope.Currency);
        if (!await wallet.AnyAsync(ct)) return null;
        var entries = await db.PersonalMoneyEntries.Where(e => wallet.Any(w => w.Id == e.WalletId) && e.OccurredOn <= to && e.Kind != PersonalMoneyEntryKind.Funding)
            .GroupBy(e => new { Opening = e.OccurredOn < from, e.Kind }).Select(g => new { g.Key.Opening, g.Key.Kind, Amount = g.Sum(e => e.Amount) }).ToListAsync(ct);
        var opening = entries.Where(x => x.Opening).Sum(x => x.Amount);
        var grant = entries.Where(x => !x.Opening && x.Kind == PersonalMoneyEntryKind.Grant).Sum(x => x.Amount);
        var close = entries.Sum(x => x.Amount);
        return new(Money(opening), Money(grant), Money(opening + grant - close), Money(close));
    }

    public async Task<List<StatisticsEntry>> EntriesAsync(StatisticsContext scope, Guid category, DateOnly startDate, DateOnly to, int offset, CancellationToken ct)
    {
        var rows = await (from t in Transactions(scope)
            where t.OccurredOn >= startDate && t.OccurredOn <= to && t.Kind == TransactionKind.Expense
            from i in t.Items where i.CategoryId == category
            orderby t.OccurredOn descending, t.Id, i.Position
            select new { t.Id, t.OccurredOn, t.Description, Item = i.Description, Paid = i.Amount + i.RefundedAmount })
            .Skip(offset).Take(51).ToListAsync(ct);
        return rows.Select(i => new StatisticsEntry(i.Id, i.OccurredOn, i.Description, i.Item, Money(i.Paid))).ToList();
    }

    public async Task<List<ForecastAccount>> ForecastAsync(StatisticsContext scope, DateOnly asOf, int days, CancellationToken ct)
    {
        var accounts = await Accounts(scope).Where(a => a.Currency == scope.Currency && a.Status == AccountStatus.Active
            && a.BalanceAnchorDate <= asOf).OrderBy(a => a.Name).ThenBy(a => a.Id).ToListAsync(ct);
        var ids = accounts.Select(a => a.Id).ToArray();
        var values = await balances.GetCurrentBalancesAsync(scope.HouseholdId, scope.MemberId, ids, asOf, ct);
        var end = asOf.AddDays(days);
        var rules = await db.Set<RecurringRule>().AsNoTracking().Where(r => r.HouseholdId == scope.HouseholdId
            && r.HouseholdMemberId == scope.MemberId && ids.Contains(r.AccountId) && !r.IsPaused && !r.IsStopped
            && !r.IsBlocked && r.NextDueOn != null && r.NextDueOn <= end && (scope.Personal || r.Visibility == TransactionVisibility.Household)).ToListAsync(ct);
        var result = new List<ForecastAccount>();
        foreach (var account in accounts)
        {
            var entries = new List<ForecastEntry>();
            foreach (var rule in rules.Where(r => r.AccountId == account.Id))
            {
                var index = rule.OccurrenceIndex;
                while (RecurringRule.DueDate(rule.StartsOn, rule.Frequency, index++) is DateOnly day && day <= end && !(day > rule.EndsOn))
                    entries.Add(new(day, rule.Name, Money(rule.Kind == TransactionKind.Expense ? -rule.Amount : rule.Amount)));
            }
            result.Add(new(account.Id, account.Name, Money(values[account.Id]), entries.OrderBy(e => e.Day).ToList()));
        }
        return result;
    }
}
