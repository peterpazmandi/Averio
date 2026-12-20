using Averio.Application.Accounts.Common;
using Averio.Application.Accounts.CreateAccount;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Domain.Accounts;
using FluentValidation;
using FluentValidation.Results;

namespace Averio.Application.Accounts.UpdateAccount;

public sealed class UpdateAccountHandler(
    ICurrentUser currentUser,
    IHouseholdRepository householdRepository,
    IAccountRepository accountRepository,
    IValidator<CreateAccountCommand> validator,
    IUnitOfWork unitOfWork,
    TimeProvider timeProvider,
    IAccountChangeRepository? changes = null)
{
    public async Task HandleAsync(UpdateAccountCommand command, CancellationToken cancellationToken)
    {
        var userId = currentUser.UserId ?? throw new AuthenticationFailedException();

        await using var writeTransaction = await unitOfWork.BeginTransactionAsync(cancellationToken);
        var household = await householdRepository.GetByIdForUserAsync(
            command.HouseholdId, userId, cancellationToken)
            ?? throw new NotFoundException("household", command.HouseholdId);
        var membership = household.Members.Single(member => member.UserId == userId && member.LeftAtUtc is null);
        var account = await accountRepository.GetVisibleByIdAsync(
            household.Id, membership.Id, command.AccountId, cancellationToken)
            ?? throw new NotFoundException("account", command.AccountId);
        if (!AccountAccess.CanModify(account, membership)) throw new ForbiddenException();
        if (account.Status == AccountStatus.Archived)
            throw new ConflictException("account_archived", "Error_AccountArchived");
        if (account.UpdatedAt != command.ExpectedUpdatedAt)
            throw new ConflictException("account_changed", "Error_AccountChanged");

        // The same validation as creation; immutable values come from the stored account.
        await validator.ValidateAndThrowAsync(new CreateAccountCommand(
            household.Id, command.Name, command.Type, account.Scope,
            command.OwnerHouseholdMemberIds, command.Visibility,
            command.IncludeInHouseholdReports, account.Currency.Value,
            account.BalanceAnchorAmount, account.BalanceAnchorDate), cancellationToken);
        var members = household.Members.Select(member => member.Id).ToHashSet();
        if (command.OwnerHouseholdMemberIds.Any(id => !members.Contains(id)))
            throw OwnerValidation("Validation_AccountOwnerOutsideHousehold");
        if (account.Scope == AccountScope.Personal
            && !command.OwnerHouseholdMemberIds.Contains(membership.Id))
            throw OwnerValidation("Validation_PersonalAccountMustIncludeYou");

        var oldName = account.Name;
        var oldType = account.Type.ToString();
        var oldVisibility = account.Visibility.ToString();
        var oldReporting = account.IncludeInHouseholdReports.ToString();
        var oldTarget = account.SavingsTarget?.ToString(System.Globalization.CultureInfo.InvariantCulture);
        var oldTargetDate = account.SavingsTargetDate?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        var oldHolders = string.Join(", ", account.Owners.Select(x => x.HouseholdMemberId).Order());
        var now = timeProvider.GetUtcNow();
        account.Update(command.Name, command.Type, command.OwnerHouseholdMemberIds,
            command.Visibility, command.IncludeInHouseholdReports, now);
        Record("Name", oldName, account.Name);
        Record("Type", oldType, account.Type.ToString());
        Record("Visibility", oldVisibility, account.Visibility.ToString());
        Record("Reporting", oldReporting, account.IncludeInHouseholdReports.ToString());
        Record("SavingsTarget", oldTarget, account.SavingsTarget?.ToString(System.Globalization.CultureInfo.InvariantCulture));
        Record("SavingsTargetDate", oldTargetDate, account.SavingsTargetDate?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture));
        Record("Holders", oldHolders,
            string.Join(", ", account.Owners.Select(x => x.HouseholdMemberId).Order()));
        await unitOfWork.SaveChangesAsync(cancellationToken);
        await writeTransaction.CommitAsync(cancellationToken);

        void Record(string field, string? before, string? after)
        {
            if (before != after) changes?.Add(AccountChange.Record(household.Id, account.Id,
                membership.Id, "Details", field, before, after, 0m,
                DateOnly.FromDateTime(now.UtcDateTime), now));
        }
    }

    private static ValidationException OwnerValidation(string code) => new(
        [new ValidationFailure("OwnerHouseholdMemberIds", code) { ErrorCode = code }]);
}

