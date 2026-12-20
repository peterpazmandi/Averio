using System.Globalization;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Domain.Accounts;

namespace Averio.Application.Accounts.Common;

public sealed record AccountChangeResult(Guid Id, string Kind, string? Field, string? Before,
    string? After, decimal Delta, DateOnly EffectiveDate, DateTimeOffset CreatedAt,
    Guid ActorMemberId, string? ActorName);

public sealed class AccountChangeHandler(
    ICurrentUser currentUser, IHouseholdRepository households, IAccountRepository accounts,
    IAccountChangeRepository changes, IAccountBalanceReader balances, IUnitOfWork unitOfWork,
    HouseholdMemberDirectory memberDirectory, TimeProvider clock)
{
    public async Task<DateTimeOffset> SetBalanceAsync(Guid householdId, Guid accountId, decimal target, decimal expectedBalance,
        DateTimeOffset expectedUpdatedAt, CancellationToken ct)
    {
        var userId = currentUser.UserId ?? throw new AuthenticationFailedException();
        await using var tx = await unitOfWork.BeginTransactionAsync(ct);
        var household = await households.GetByIdForUserAsync(householdId, userId, ct)
            ?? throw new NotFoundException("household", householdId);
        var member = household.Members.Single(x => x.UserId == userId && x.LeftAtUtc is null);
        var account = await accounts.GetVisibleByIdAsync(householdId, member.Id, accountId, ct)
            ?? throw new NotFoundException("account", accountId);
        if (!AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        if (account.Status != AccountStatus.Active)
            throw new ConflictException("account_archived", "Error_AccountArchived");
        if (account.UpdatedAt != expectedUpdatedAt)
            throw new ConflictException("account_changed", "Error_AccountChanged");
        const decimal maximum = 999999999999999.9999m;
        if (target < -maximum || target > maximum || decimal.Round(target, 4) != target)
            throw new ArgumentOutOfRangeException(nameof(target));

        var now = clock.GetUtcNow();
        var today = DateOnly.FromDateTime(now.UtcDateTime);
        if (today < account.BalanceAnchorDate)
            throw new BusinessRuleException("account_balance_date_future", "Error_AccountBalanceDateFuture");
        var before = (await balances.GetCurrentBalancesAsync(householdId, member.Id,
            [accountId], today, ct)).GetValueOrDefault(accountId, account.BalanceAnchorAmount);
        if (before != expectedBalance)
            throw new ConflictException("account_balance_changed", "Error_AccountBalanceChanged");
        if (before == target) return account.UpdatedAt;
        account.TouchBalance(now);
        changes.Add(AccountChange.Record(householdId, accountId, member.Id, "Balance", null,
            before.ToString(CultureInfo.InvariantCulture), target.ToString(CultureInfo.InvariantCulture),
            target - before, today, now));
        await unitOfWork.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return account.UpdatedAt;
    }

    public async Task<IReadOnlyList<AccountChangeResult>> ListAsync(Guid householdId, Guid accountId, CancellationToken ct)
    {
        var userId = currentUser.UserId ?? throw new AuthenticationFailedException();
        var household = await households.GetByIdForUserAsync(householdId, userId, ct)
            ?? throw new NotFoundException("household", householdId);
        var member = household.Members.Single(x => x.UserId == userId && x.LeftAtUtc is null);
        var account = await accounts.GetVisibleByIdAsync(householdId, member.Id, accountId, ct)
            ?? throw new NotFoundException("account", accountId);
        // History is private whenever the account is private, including after a visibility change.
        if (account.Scope != AccountScope.Household && !account.Owners.Any(x => x.HouseholdMemberId == member.Id))
            throw new ForbiddenException();
        var names = await memberDirectory.GetAsync(household, ct);
        return (await changes.ListAsync(householdId, accountId, ct))
            .Select(x => new AccountChangeResult(x.Id, x.Kind, x.Field, x.Before, x.After,
                x.Delta, x.EffectiveDate, x.CreatedAt, x.ActorMemberId,
                names.GetValueOrDefault(x.ActorMemberId))).ToArray();
    }
}
