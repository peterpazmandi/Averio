using Averio.Application.Accounts.Common;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;

namespace Averio.Application.Accounts.GetAccounts;

public sealed class GetAccountsHandler(
    ICurrentUser currentUser,
    IHouseholdRepository householdRepository,
    IAccountRepository accountRepository,
    IAccountBalanceReader accountBalanceReader,
    HouseholdMemberDirectory memberDirectory,
    TimeProvider timeProvider)
{
    public async Task<IEnumerable<AccountResult>> HandleAsync(
        Guid householdId,
        bool includeArchived,
        CancellationToken cancellationToken)
    {
        var userId = currentUser.UserId
            ?? throw new AuthenticationFailedException();

        var household =
            await householdRepository.GetByIdForUserAsync(
                householdId,
                userId,
                cancellationToken)
            ?? throw new NotFoundException("household", householdId);

        var membership = household.Members.Single(
            member => member.UserId == userId && member.LeftAtUtc is null);

        var accounts = await accountRepository.GetVisibleAsync(
            householdId,
            membership.Id,
            includeArchived,
            cancellationToken);

        var asOf = DateOnly.FromDateTime(
            timeProvider.GetUtcNow().UtcDateTime);

        var balances = await accountBalanceReader.GetCurrentBalancesAsync(
            householdId,
            membership.Id,
            accounts.Select(account => account.Id).ToArray(),
            asOf,
            cancellationToken);

        var names = await memberDirectory.GetAsync(
            household,
            cancellationToken);

        return accounts
            .Select(account => AccountResult.From(
                account,
                names,
                balances.GetValueOrDefault(
                    account.Id,
                    account.BalanceAnchorAmount), household.Members.Select(x => x.Id).ToArray()))
            .ToArray();
    }
}

