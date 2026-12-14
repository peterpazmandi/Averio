using System.Globalization;
using Averio.Application.Goals;
using Averio.Application.Common.Abstractions;
using Averio.Application.Statistics.Reports;
using Averio.Domain.Accounts;
using Averio.Domain.Goals;
using Averio.Domain.Transactions;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Persistence.Repositories;

internal sealed class GoalRepository(AverioDbContext db, IAccountBalanceReader balances) : IGoalRepository
{
    public void Add(Goal goal) => db.Goals.Add(goal);
    public void Add(GoalContribution contribution) => db.GoalContributions.Add(contribution);
    public void Add(GoalAllocation allocation) => db.GoalAllocations.Add(allocation);
    public void Add(GoalPurchase purchase) => db.GoalPurchases.Add(purchase);
    public void Remove(GoalContribution contribution) => db.GoalContributions.Remove(contribution);
    public void Remove(GoalAllocation allocation) => db.GoalAllocations.Remove(allocation);
    public void Remove(GoalPurchase purchase) => db.GoalPurchases.Remove(purchase);
    public void Remove(Goal goal) => db.Goals.Remove(goal);

    public Task<Goal?> GetVisibleAsync(Guid householdId, Guid memberId, Guid goalId, CancellationToken ct)
        => db.Goals.SingleOrDefaultAsync(g => g.HouseholdId == householdId && g.Id == goalId
            && (g.OwnerHouseholdMemberId == null || g.OwnerHouseholdMemberId == memberId), ct);

    public Task<GoalContribution?> GetContributionAsync(Guid transferId, CancellationToken ct)
        => db.GoalContributions.SingleOrDefaultAsync(x => x.TransferId == transferId, ct);

    public Task<GoalAllocation?> GetAllocationAsync(Guid householdId, Guid goalId, Guid allocationId, CancellationToken ct)
        => db.GoalAllocations.SingleOrDefaultAsync(x => x.HouseholdId == householdId && x.GoalId == goalId && x.Id == allocationId, ct);

    public Task<GoalPurchase?> GetPurchaseAsync(Guid transactionId, CancellationToken ct)
        => db.GoalPurchases.SingleOrDefaultAsync(x => x.TransactionId == transactionId, ct);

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
            .SumAsync(a => (decimal?)a.Amount, ct) ?? 0m;
        var linked = await (from link in db.GoalContributions
            join transfer in db.Transfers on link.TransferId equals transfer.Id
            where link.HouseholdId == householdId && transfer.DestinationAccountId == accountId
                && transfer.VoidedAt == null && transfer.OccurredOn <= today
            select (decimal?)transfer.ReceivedAmount).SumAsync(ct) ?? 0m;
        var spent = (await ActivePurchasesAsync(householdId, ct))
            .Where(x => x.AccountId == accountId).Sum(x => x.Amount);
        return Math.Max(0m, manual + linked - spent);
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
        string Description, DateOnly OccurredOn, decimal Amount);
    private async Task<List<EffectivePurchase>> ActivePurchasesAsync(Guid householdId, CancellationToken ct)
    {
        var rows = await (from purchase in db.GoalPurchases.AsNoTracking()
            join transaction in db.Transactions.AsNoTracking() on purchase.TransactionId equals transaction.Id
            join goal in db.Goals.AsNoTracking() on purchase.GoalId equals goal.Id
            where purchase.HouseholdId == householdId && transaction.HouseholdId == householdId
                && transaction.Status == TransactionStatus.Posted && transaction.AccountId == purchase.AccountId
                && (goal.OwnerHouseholdMemberId != null || transaction.Visibility == TransactionVisibility.Household)
            select new { purchase.GoalId, purchase.AccountId, purchase.TransactionId,
                transaction.Description, transaction.OccurredOn,
                Allocated = purchase.Amount, Actual = transaction.Amount }).ToListAsync(ct);
        return rows.Select(x => new EffectivePurchase(x.GoalId, x.AccountId, x.TransactionId,
            x.Description, x.OccurredOn,
            Math.Min(x.Allocated, x.Actual))).ToList();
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
                transaction.Description, transaction.OccurredOn }).ToListAsync(ct);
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
        return goals.Select(g =>
        {
            var saved = amounts.GetValueOrDefault(g.Id) + allocations.Where(x => x.GoalId == g.Id).Sum(x => x.Amount);
            var spent = purchases.Where(x => x.GoalId == g.Id).Sum(x => x.Amount);
            var remaining = Math.Max(0m, g.TargetAmount - saved);
            var monthly = StatisticsReports.MonthlyRequired(remaining, g.TargetDate, today);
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
                        Money(active?.Amount ?? 0m), active is not null);
                }).ToArray(),
                allocations.Any(x => x.GoalId == g.Id && underfunded.Contains(x.AccountId))
                    || linkedAccounts.Any(x => x.GoalId == g.Id && underfunded.Contains(x.AccountId)));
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
            output.Add(new(id, Money(balance), Money(reserved), Money(Math.Max(0m, balance - reserved))));
        }
        return output;
    }
}
