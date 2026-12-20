using Averio.Application.Accounts.Common;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;

namespace Averio.Application.Accounts.ArchiveAccount;

public sealed class ArchiveAccountHandler(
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

        var wasActive = account.Status == Averio.Domain.Accounts.AccountStatus.Active;
        var now = timeProvider.GetUtcNow();
        account.Archive(now);
        if (wasActive) changes?.Add(Averio.Domain.Accounts.AccountChange.Record(householdId, accountId,
            membership.Id, "Archived", null, "Active", "Archived", 0m,
            DateOnly.FromDateTime(now.UtcDateTime), now));

        await unitOfWork.SaveChangesAsync(cancellationToken);
        await writeTransaction.CommitAsync(cancellationToken);
    }
}
