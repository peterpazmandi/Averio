using Averio.Application.Common.Abstractions;
using Averio.Domain.Accounts;
using Averio.Domain.Transactions;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Persistence.Repositories;

internal sealed class AccountBalanceReader(AverioDbContext dbContext) : IAccountBalanceReader
{
    public async Task<IReadOnlyDictionary<Guid, decimal>> GetCurrentBalancesAsync(
        Guid householdId, Guid householdMemberId, IReadOnlyCollection<Guid> accountIds,
        DateOnly asOf, CancellationToken cancellationToken)
    {
        if (accountIds.Count == 0) return new Dictionary<Guid, decimal>();
        var ids = accountIds.Distinct().ToArray();
        var visible = dbContext.Accounts.AsNoTracking().Where(a =>
            a.HouseholdId == householdId && ids.Contains(a.Id)
            && (a.Visibility == AccountVisibility.Household
                || a.Owners.Any(o => o.HouseholdMemberId == householdMemberId)));

        var anchors = visible.Select(a => new { AccountId = a.Id, Amount = a.BalanceAnchorAmount });
        var transactions = from t in dbContext.Transactions.AsNoTracking()
            join a in visible on t.AccountId equals a.Id
            where t.HouseholdId == householdId && t.Status == TransactionStatus.Posted
                && t.OccurredOn >= a.BalanceAnchorDate && t.OccurredOn <= asOf
                && (t.Visibility == TransactionVisibility.Household
                    || a.Owners.Any(o => o.HouseholdMemberId == householdMemberId))
            select new { AccountId = a.Id,
                Amount = t.Kind == TransactionKind.Expense
                    ? -(t.Amount + t.Items.Sum(i => i.RefundedAmount)) : t.Amount };

        // Every leg uses only the visible side of a transfer, preserving private account boundaries.
        var transfers = dbContext.Transfers.AsNoTracking().Where(t =>
            t.HouseholdId == householdId && t.VoidedAt == null && t.OccurredOn <= asOf);
        var outgoing = from t in transfers join a in visible on t.SourceAccountId equals a.Id
            where t.OccurredOn >= a.BalanceAnchorDate
            select new { AccountId = a.Id, Amount = -t.SentAmount };
        var incoming = from t in transfers join a in visible on t.DestinationAccountId equals a.Id
            where t.OccurredOn >= a.BalanceAnchorDate
            select new { AccountId = a.Id, Amount = t.ReceivedAmount };
        var corrections = from c in dbContext.AccountChanges.AsNoTracking()
            join a in visible on new { c.HouseholdId, c.AccountId }
                equals new { a.HouseholdId, AccountId = a.Id }
            where c.Kind == "Balance" && c.EffectiveDate >= a.BalanceAnchorDate
                && c.EffectiveDate <= asOf
            select new { AccountId = a.Id, Amount = c.Delta };

        // One SQL statement means anchor, movements and corrections share one committed snapshot.
        return await anchors.Concat(transactions).Concat(outgoing).Concat(incoming)
            .Concat(corrections).GroupBy(x => x.AccountId)
            .Select(g => new { AccountId = g.Key, Balance = g.Sum(x => x.Amount) })
            .ToDictionaryAsync(x => x.AccountId, x => x.Balance, cancellationToken);
    }
}
