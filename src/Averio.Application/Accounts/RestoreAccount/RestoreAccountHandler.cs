using Averio.Application.Accounts.Common;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;

namespace Averio.Application.Accounts.RestoreAccount;

public sealed class RestoreAccountHandler(
    ICurrentUser currentUser,
    IHouseholdRepository householdRepository,
    IAccountRepository accountRepository,
    IUnitOfWork unitOfWork,
    TimeProvider timeProvider,
    IAccountChangeRepository? changes = null)
{
    public async Task HandleAsync(
        Guid householdId,
        Guid accountId,
        CancellationToken cancellationToken)
    {
        var userId = currentUser.UserId
            ?? throw new AuthenticationFailedException();

        await using var writeTransaction = await unitOfWork.BeginTransactionAsync(cancellationToken);

        var household =
            await householdRepository.GetByIdForUserAsync(
                householdId,
                userId,
                cancellationToken)
            ?? throw new NotFoundException(
                "household",
                householdId);

        var membership = household.Members.Single(
            member => member.UserId == userId && member.LeftAtUtc is null);

        var account =
            await accountRepository.GetVisibleByIdAsync(
                householdId,
                membership.Id,
                accountId,
                cancellationToken)
            ?? throw new NotFoundException(
                "account",
                accountId);

        if (!AccountAccess.CanModify(account, membership))
        {
            throw new ForbiddenException();
        }

        var wasArchived = account.Status == Averio.Domain.Accounts.AccountStatus.Archived;
        var now = timeProvider.GetUtcNow();
        account.Restore(now);
        if (wasArchived) changes?.Add(Averio.Domain.Accounts.AccountChange.Record(householdId, accountId,
            membership.Id, "Restored", null, "Archived", "Active", 0m,
            DateOnly.FromDateTime(now.UtcDateTime), now));

        await unitOfWork.SaveChangesAsync(cancellationToken);
        await writeTransaction.CommitAsync(cancellationToken);
    }
}
