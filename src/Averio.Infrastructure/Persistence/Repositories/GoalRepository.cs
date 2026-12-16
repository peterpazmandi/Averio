using System.Globalization;
using Averio.Application.Goals;
using Averio.Application.Common.Abstractions;
using Averio.Application.Statistics.Reports;
using Averio.Domain.Accounts;
using Averio.Domain.Goals;
using Averio.Domain.Households;
using Averio.Domain.Transactions;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Persistence.Repositories;

internal sealed class GoalRepository(AverioDbContext db, IAccountBalanceReader balances, TimeProvider clock) : IGoalRepository
{
    public void Add(Goal goal) => db.Goals.Add(goal);
    public void Add(GoalContribution contribution) => db.GoalContributions.Add(contribution);
    public void Add(GoalAllocation allocation) => db.GoalAllocations.Add(allocation);
    public void Add(GoalPurchase purchase) => db.GoalPurchases.Add(purchase);
    public void Add(GoalActivity activity) => db.GoalActivities.Add(activity);
    public void Add(GoalAutoAllocationRule rule) => db.GoalAutoAllocationRules.Add(rule);
    public void Remove(GoalContribution contribution) => db.GoalContributions.Remove(contribution);
    public void Remove(GoalAllocation allocation) => db.GoalAllocations.Remove(allocation);
    public void Remove(GoalPurchase purchase) => db.GoalPurchases.Remove(purchase);
    public void Remove(Goal goal) => db.Goals.Remove(goal);

    public Task<Goal?> GetVisibleAsync(Guid householdId, Guid memberId, Guid goalId, CancellationToken ct)
        => db.Goals.SingleOrDefaultAsync(g => g.HouseholdId == householdId && g.Id == goalId
            && (g.OwnerHouseholdMemberId == null || g.OwnerHouseholdMemberId == memberId), ct);

    public Task<GoalContribution?> GetContributionAsync(Guid transferId, CancellationToken ct)
        => db.GoalContributions.SingleOrDefaultAsync(x => x.TransferId == transferId, ct);

    public Task<Guid?> GetAllocationAccountIdAsync(Guid householdId, Guid goalId, Guid allocationId, CancellationToken ct)
        => db.GoalAllocations.Where(x => x.HouseholdId == householdId && x.GoalId == goalId && x.Id == allocationId)
            .Select(x => (Guid?)x.AccountId).SingleOrDefaultAsync(ct);

    public async Task<GoalAllocation?> GetAllocationForUpdateAsync(Guid householdId, Guid goalId, Guid allocationId, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Allocation updates require an account-locked transaction.");
        // The account lock serializes allocation changes. Refresh any older tracked copy
        // only after acquiring it, including when another request changed or deleted the row.
        var tracked = db.GoalAllocations.Local.SingleOrDefault(x => x.Id == allocationId);
        if (tracked is not null)
        {
            await db.Entry(tracked).ReloadAsync(ct);
            return db.Entry(tracked).State != EntityState.Detached
                && tracked.HouseholdId == householdId && tracked.GoalId == goalId ? tracked : null;
        }
        return await db.GoalAllocations.SingleOrDefaultAsync(x => x.HouseholdId == householdId
            && x.GoalId == goalId && x.Id == allocationId, ct);
    }

    public Task<GoalPurchase?> GetPurchaseAsync(Guid transactionId, CancellationToken ct)
        => db.GoalPurchases.SingleOrDefaultAsync(x => x.TransactionId == transactionId, ct);

    public Task<GoalAutoAllocationRule?> GetAutoRuleAsync(Guid householdId, Guid goalId, Guid ruleId, CancellationToken ct)
        => db.GoalAutoAllocationRules.SingleOrDefaultAsync(x => x.HouseholdId == householdId
            && x.GoalId == goalId && x.Id == ruleId, ct);

    public Task<HouseholdMember?> GetActiveMemberAsync(Guid householdId, Guid memberId, CancellationToken ct)
        => db.HouseholdMembers.SingleOrDefaultAsync(x => x.HouseholdId == householdId
            && x.Id == memberId && x.LeftAtUtc == null, ct);

    public async Task<List<GoalAutoAllocationRule>> DueAutoRulesAsync(DateOnly today, CancellationToken ct)
    {
        var month = new DateOnly(today.Year, today.Month, 1);
        var monthEnd = new DateTimeOffset(month.AddMonths(1).ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
        return await db.GoalAutoAllocationRules.Where(x => x.Active && x.DayOfMonth <= today.Day
            && x.LastAppliedPeriod != month
            && x.CreatedAt < monthEnd
            && !db.GoalAllocations.Any(a => a.AutoRuleId == x.Id && a.AutoPeriod == month))
            .OrderBy(x => x.Id).ToListAsync(ct);
    }

    public Task<bool> AutoAllocationExistsAsync(Guid ruleId, DateOnly period, CancellationToken ct)
        => db.GoalAllocations.AnyAsync(x => x.AutoRuleId == ruleId && x.AutoPeriod == period, ct);

    public Task<bool> HasPurchaseSettlementAsync(Guid householdId, Guid transferId, CancellationToken ct)
        => db.GoalPurchases.AnyAsync(x => x.HouseholdId == householdId && x.SettlementTransferId == transferId, ct);

    public async Task<decimal> SettlementUsedAsync(Guid householdId, Guid transferId, CancellationToken ct,
        Guid? excludingTransactionId = null)
        => (await ActivePurchasesAsync(householdId, ct))
            .Where(x => x.SettlementTransferId == transferId && x.TransactionId != excludingTransactionId
                && x.ValidSettlementRoute).Sum(x => x.Amount);

    public async Task<Account?> LockAccountAsync(Guid householdId, Guid accountId, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Account allocation locks require a transaction.");
        await db.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value" FROM accounts
            WHERE household_id = {householdId} AND id = {accountId} FOR UPDATE
            """).ToListAsync(ct);
        return await db.Accounts.AsNoTracking().Include(a => a.Owners)
            .SingleOrDefaultAsync(a => a.HouseholdId == householdId && a.Id == accountId, ct);
    }

    public async Task<decimal> ReservedInAccountAsync(Guid householdId, Guid accountId, DateOnly today, CancellationToken ct)
    {
        var manual = await db.GoalAllocations.Where(a => a.HouseholdId == householdId && a.AccountId == accountId)
            .GroupBy(a => a.GoalId)
            .Select(g => new { GoalId = g.Key, Amount = g.Sum(a => a.Amount) })
            .ToListAsync(ct);
        var linked = await (from link in db.GoalContributions
            join transfer in db.Transfers on link.TransferId equals transfer.Id
            where link.HouseholdId == householdId && transfer.DestinationAccountId == accountId
                && transfer.VoidedAt == null && transfer.OccurredOn <= today
            group transfer.ReceivedAmount by link.GoalId into funding
            select new { GoalId = funding.Key, Amount = funding.Sum() }).ToListAsync(ct);
        var spent = (await ActivePurchasesAsync(householdId, ct))
            .Where(x => x.AccountId == accountId && x.Settled)
            .GroupBy(x => x.GoalId)
            .ToDictionary(g => g.Key, g => g.Sum(x => x.Amount));

        // A purchase can outlast its funding. Its excess cannot release another goal's reserve.
        return manual.Concat(linked).GroupBy(x => x.GoalId)
            .Sum(g => Math.Max(0m, g.Sum(x => x.Amount) - spent.GetValueOrDefault(g.Key)));
    }

    public async Task<decimal> ReservedForGoalAccountAsync(Guid householdId, Guid goalId, Guid accountId, DateOnly today, CancellationToken ct)
    {
        var manual = await db.GoalAllocations.Where(x => x.HouseholdId == householdId
            && x.GoalId == goalId && x.AccountId == accountId).SumAsync(x => (decimal?)x.Amount, ct) ?? 0m;
        var linked = await (from link in db.GoalContributions
            join transfer in db.Transfers on link.TransferId equals transfer.Id
            where link.HouseholdId == householdId && link.GoalId == goalId
                && transfer.DestinationAccountId == accountId && transfer.VoidedAt == null && transfer.OccurredOn <= today
            select (decimal?)transfer.ReceivedAmount).SumAsync(ct) ?? 0m;
        var spent = (await ActivePurchasesAsync(householdId, ct))
            .Where(x => x.GoalId == goalId && x.AccountId == accountId).Sum(x => x.Amount);
        return manual + linked - spent;
    }

    private sealed record EffectivePurchase(Guid GoalId, Guid AccountId, Guid TransactionId,
        string Description, DateOnly OccurredOn, decimal Amount, bool Settled,
        Guid? SettlementTransferId, bool ValidSettlementRoute);
    private async Task<List<EffectivePurchase>> ActivePurchasesAsync(Guid householdId, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        var rows = await (from purchase in db.GoalPurchases.AsNoTracking()
            join transaction in db.Transactions.AsNoTracking() on purchase.TransactionId equals transaction.Id
            join goal in db.Goals.AsNoTracking() on purchase.GoalId equals goal.Id
            join settlement in db.Transfers.AsNoTracking() on purchase.SettlementTransferId equals (Guid?)settlement.Id into settlements
            from settlement in settlements.DefaultIfEmpty()
            where purchase.HouseholdId == householdId && transaction.HouseholdId == householdId
                && transaction.Status == TransactionStatus.Posted
                && transaction.Kind == TransactionKind.Expense && transaction.OccurredOn <= today
                && (goal.OwnerHouseholdMemberId != null || transaction.Visibility == TransactionVisibility.Household)
            select new { purchase.GoalId, purchase.AccountId, purchase.TransactionId,
                transaction.Description, transaction.OccurredOn,
                Allocated = purchase.Amount, Actual = transaction.Amount,
                ExpenseAccountId = transaction.AccountId,
                SettlementId = purchase.SettlementTransferId,
                SettlementAmount = settlement != null ? settlement.SentAmount : 0m,
                ValidRoute = settlement != null && settlement.VoidedAt == null && settlement.OccurredOn <= today
                    && settlement.SourceAccountId == purchase.AccountId
                    && settlement.DestinationAccountId == transaction.AccountId }).ToListAsync(ct);
        var settlementTotals = rows.Where(x => x.SettlementId is not null)
            .Where(x => x.ValidRoute)
            .GroupBy(x => x.SettlementId!.Value).ToDictionary(x => x.Key, x => x.Sum(p => Math.Min(p.Allocated, p.Actual)));
        return rows.Select(x => new EffectivePurchase(x.GoalId, x.AccountId, x.TransactionId,
            x.Description, x.OccurredOn,
            Math.Min(x.Allocated, x.Actual), x.AccountId == x.ExpenseAccountId
                || x.ValidRoute && x.SettlementId is { } transferId
                    && settlementTotals[transferId] <= x.SettlementAmount,
            x.SettlementId, x.ValidRoute)).ToList();
    }

    public async Task LockTransferAsync(Guid householdId, Guid transferId, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Contribution locks require a transaction.");
        await db.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value" FROM transfers
            WHERE household_id = {householdId} AND id = {transferId} FOR UPDATE
            """).ToListAsync(ct);
    }

    public async Task<List<GoalView>> ListAsync(Guid householdId, Guid memberId, DateOnly today, CancellationToken ct)
    {
        var goals = await db.Goals.AsNoTracking().Where(g => g.HouseholdId == householdId
            && (g.OwnerHouseholdMemberId == null || g.OwnerHouseholdMemberId == memberId))
            .OrderBy(g => g.Name).ThenBy(g => g.Id).ToListAsync(ct);
        var ids = goals.Select(g => g.Id).ToArray();
        var amounts = await (from link in db.GoalContributions.AsNoTracking()
            join transfer in db.Transfers.AsNoTracking() on link.TransferId equals transfer.Id
            where link.HouseholdId == householdId && ids.Contains(link.GoalId)
                && transfer.VoidedAt == null && transfer.OccurredOn <= today
            group transfer by link.GoalId into grouped
            select new { GoalId = grouped.Key, Amount = grouped.Sum(t => t.ReceivedAmount) })
            .ToDictionaryAsync(x => x.GoalId, x => x.Amount, ct);
        var allocations = await (from allocation in db.GoalAllocations.AsNoTracking()
            join account in db.Accounts.AsNoTracking() on allocation.AccountId equals account.Id
            where allocation.HouseholdId == householdId && ids.Contains(allocation.GoalId)
            select new { allocation.GoalId, allocation.Id, allocation.AccountId,
                AccountName = account.Name, allocation.Amount,
                CanView = account.Visibility == AccountVisibility.Household
                    || account.Owners.Any(owner => owner.HouseholdMemberId == memberId),
                CanModify = account.Scope == AccountScope.Household
                    || account.Owners.Any(owner => owner.HouseholdMemberId == memberId) }).ToListAsync(ct);
        var purchases = await ActivePurchasesAsync(householdId, ct);
        var visiblePurchases = await (from purchase in db.GoalPurchases.AsNoTracking()
            join transaction in db.VisibleTransactions(householdId, memberId).AsNoTracking()
                on purchase.TransactionId equals transaction.Id
            where purchase.HouseholdId == householdId && ids.Contains(purchase.GoalId)
            select new { purchase.GoalId, purchase.TransactionId,
                transaction.Description, transaction.OccurredOn,
                purchase.SettlementTransferId }).ToListAsync(ct);
        var linkedAccounts = await (from link in db.GoalContributions.AsNoTracking()
            join transfer in db.Transfers.AsNoTracking() on link.TransferId equals transfer.Id
            where link.HouseholdId == householdId && ids.Contains(link.GoalId)
                && transfer.VoidedAt == null && transfer.OccurredOn <= today
            select new { link.GoalId, AccountId = transfer.DestinationAccountId }).ToListAsync(ct);
        var usedAccountIds = allocations.Select(x => x.AccountId).Concat(linkedAccounts.Select(x => x.AccountId))
            .Distinct().ToArray();
        var visibleAccountIds = await db.Accounts.AsNoTracking().Where(a => a.HouseholdId == householdId
            && usedAccountIds.Contains(a.Id) && (a.Visibility == AccountVisibility.Household
                || a.Owners.Any(o => o.HouseholdMemberId == memberId)))
            .Select(a => a.Id).ToArrayAsync(ct);
        var currentBalances = await balances.GetCurrentBalancesAsync(householdId, memberId, visibleAccountIds, today, ct);
        var underfunded = new HashSet<Guid>();
        foreach (var accountId in visibleAccountIds)
        {
            var reserved = await ReservedInAccountAsync(householdId, accountId, today, ct);
            if (!currentBalances.TryGetValue(accountId, out var balance) || reserved > balance)
                underfunded.Add(accountId);
        }
        // Only the actor's fully visible, writable transfer IDs leave this repository.
        // Household goal totals can include a private source only when its destination is shared.
        var visibleLinks = await (from link in db.GoalContributions.AsNoTracking()
            join transfer in db.Transfers.AsNoTracking() on link.TransferId equals transfer.Id
            where link.HouseholdId == householdId && ids.Contains(link.GoalId)
                && db.Accounts.Any(a => a.Id == transfer.SourceAccountId && a.HouseholdId == householdId
                    && (a.Visibility == AccountVisibility.Household
                        || a.Owners.Any(o => o.HouseholdMemberId == memberId)))
                && db.Accounts.Any(a => a.Id == transfer.DestinationAccountId && a.HouseholdId == householdId
                    && (a.Visibility == AccountVisibility.Household
                        || a.Owners.Any(o => o.HouseholdMemberId == memberId)))
            select new { link.GoalId, link.TransferId }).ToListAsync(ct);
        var activity = await db.GoalActivities.AsNoTracking().Where(x => x.HouseholdId == householdId
            && ids.Contains(x.GoalId)).OrderByDescending(x => x.CreatedAt).ThenByDescending(x => x.Id)
            .Take(300).ToListAsync(ct);
        var historicalTransferIds = activity.Where(x => x.TransferId is not null)
            .Select(x => x.TransferId!.Value).Distinct().ToArray();
        var visibleActivityTransferIds = (await db.Transfers.AsNoTracking()
            .Where(transfer => transfer.HouseholdId == householdId && historicalTransferIds.Contains(transfer.Id)
                && db.Accounts.Any(a => a.Id == transfer.SourceAccountId && a.HouseholdId == householdId
                    && (a.Visibility == AccountVisibility.Household
                        || a.Owners.Any(o => o.HouseholdMemberId == memberId)))
                && db.Accounts.Any(a => a.Id == transfer.DestinationAccountId && a.HouseholdId == householdId
                    && (a.Visibility == AccountVisibility.Household
                        || a.Owners.Any(o => o.HouseholdMemberId == memberId))))
            .Select(x => x.Id).ToArrayAsync(ct)).ToHashSet();
        var activityAccounts = await db.Accounts.AsNoTracking().Where(a => a.HouseholdId == householdId
            && (a.Visibility == AccountVisibility.Household
                || a.Owners.Any(o => o.HouseholdMemberId == memberId)))
            .Select(a => new { a.Id, a.Name }).ToDictionaryAsync(a => a.Id, a => a.Name, ct);
        var actorNames = await (from member in db.HouseholdMembers.AsNoTracking()
            join user in db.Users.AsNoTracking() on member.UserId equals user.Id
            where member.HouseholdId == householdId
            select new { member.Id, user.DisplayName }).ToDictionaryAsync(x => x.Id, x => x.DisplayName, ct);
        var rules = await (from rule in db.GoalAutoAllocationRules.AsNoTracking()
            join goal in db.Goals.AsNoTracking() on rule.GoalId equals goal.Id
            join account in db.Accounts.AsNoTracking() on rule.AccountId equals account.Id
            where rule.HouseholdId == householdId && ids.Contains(rule.GoalId)
                && (rule.OwnerMemberId == memberId
                    || goal.OwnerHouseholdMemberId == null && account.Visibility == AccountVisibility.Household)
            select rule).ToListAsync(ct);
        return goals.Select(g =>
        {
            var saved = amounts.GetValueOrDefault(g.Id) + allocations.Where(x => x.GoalId == g.Id).Sum(x => x.Amount);
            var spent = purchases.Where(x => x.GoalId == g.Id).Sum(x => x.Amount);
            var remaining = Math.Max(0m, g.TargetAmount - saved);
            var monthly = StatisticsReports.MonthlyRequired(remaining, g.TargetDate, today);
            DateOnly? estimated = null;
            if (remaining <= 0m) estimated = today;
            else if (g.PlannedMonthlyAmount is { } planned && planned > 0m)
            {
                var months = decimal.Ceiling(remaining / planned);
                if (months <= 1200m) estimated = new DateOnly(today.Year, today.Month, 1).AddMonths((int)months - 1);
            }
            bool? onTrack = remaining <= 0m ? true : g.TargetDate is null || g.PlannedMonthlyAmount is null
                ? null : estimated is { } finish && finish <= g.TargetDate;
            return new GoalView(g.Id, g.Name, g.Description, g.Currency.Value,
                Money(g.TargetAmount), g.TargetDate, g.OwnerHouseholdMemberId,
                Money(saved), Money(remaining), monthly is { } amount ? Money(amount) : null,
                g.UpdatedAt, visibleLinks.Where(x => x.GoalId == g.Id).Select(x => x.TransferId).ToArray(),
                allocations.Where(x => x.GoalId == g.Id && x.CanView)
                    .Select(x => new GoalAllocationView(x.Id, x.AccountId, x.AccountName, Money(x.Amount), x.CanModify)).ToArray(),
                Money(spent), Money(Math.Max(0m, saved - spent)),
                visiblePurchases.Where(x => x.GoalId == g.Id).Select(x =>
                {
                    var active = purchases.SingleOrDefault(p => p.TransactionId == x.TransactionId && p.GoalId == g.Id);
                    return new GoalPurchaseView(x.TransactionId, x.Description, x.OccurredOn,
                        Money(active?.Amount ?? 0m), active is not null,
                        active?.AccountId ?? Guid.Empty, active?.Settled ?? false,
                        x.SettlementTransferId is not null);
                }).ToArray(),
                allocations.Any(x => x.GoalId == g.Id && underfunded.Contains(x.AccountId))
                    || linkedAccounts.Any(x => x.GoalId == g.Id && underfunded.Contains(x.AccountId)),
                g.PlannedMonthlyAmount is { } plan ? Money(plan) : null, estimated, onTrack,
                activity.Where(x => x.GoalId == g.Id && (x.TransferId is null
                    || visibleActivityTransferIds.Contains(x.TransferId.Value) || x.ActorMemberId == memberId))
                    .Take(30).Select(x => new GoalActivityView(x.Id, x.Type, Money(x.Amount), x.CreatedAt,
                        x.AccountId is { } accountId && activityAccounts.TryGetValue(accountId, out var name)
                            ? name : null,
                        x.RelatedGoalId is { } other ? goals.FirstOrDefault(goal => goal.Id == other)?.Name : null,
                        x.ActorMemberId is { } actorId && actorNames.TryGetValue(actorId, out var actorName)
                            ? actorName : null))
                    .ToArray(),
                rules.Where(x => x.GoalId == g.Id).Select(x => new GoalAutoRuleView(x.Id, x.AccountId,
                    Money(x.Amount), x.DayOfMonth, x.Active, x.LastSkippedAt)).ToArray());
        }).ToList();
    }

    private static string Money(decimal amount) => amount.ToString("0.####", CultureInfo.InvariantCulture);

    public async Task<List<GoalAccountAvailability>> AccountAvailabilityAsync(Guid householdId, Guid memberId,
        DateOnly today, CancellationToken ct)
    {
        var accounts = await db.Accounts.AsNoTracking().Where(a => a.HouseholdId == householdId
            && a.Status == AccountStatus.Active && a.CutoverAtUtc == null
            && (a.Scope == AccountScope.Household || a.Owners.Any(o => o.HouseholdMemberId == memberId)))
            .Select(a => a.Id).ToArrayAsync(ct);
        var current = await balances.GetCurrentBalancesAsync(householdId, memberId, accounts, today, ct);
        var output = new List<GoalAccountAvailability>();
        foreach (var id in accounts)
        {
            if (!current.TryGetValue(id, out var balance)) continue;
            var reserved = await ReservedInAccountAsync(householdId, id, today, ct);
            var committed = (await ActivePurchasesAsync(householdId, ct))
                .Where(x => x.AccountId == id && !x.Settled).Sum(x => x.Amount);
            output.Add(new(id, Money(balance), Money(reserved), Money(Math.Max(0m, balance - reserved)), Money(committed)));
        }
        return output;
    }
}
