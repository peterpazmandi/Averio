using System.Globalization;
using Averio.Application.Common.Abstractions;
using Averio.Application.Accounts.Common;
using Averio.Application.Common.Exceptions;
using Averio.Application.Transfers;
using Averio.Domain.Accounts;
using Averio.Domain.Common;
using Averio.Domain.Goals;
using Averio.Domain.Households;
using Averio.Domain.Transactions;

namespace Averio.Application.Goals;

public sealed record GoalView(Guid Id, string Name, string? Description, string Currency, string TargetAmount,
    DateOnly? TargetDate, Guid? OwnerHouseholdMemberId, string Saved, string Remaining,
    string? MonthlyRequired, DateTimeOffset Version, IReadOnlyList<Guid> LinkedTransferIds,
    IReadOnlyList<GoalAllocationView> Allocations, string Spent, string Available,
    IReadOnlyList<GoalPurchaseView> Purchases, bool Underfunded);
public sealed record GoalAllocationView(Guid Id, Guid AccountId, string AccountName, string Amount, bool CanModify);
public sealed record GoalPurchaseView(Guid TransactionId, string Description, DateOnly OccurredOn, string Amount, bool IsActive);
public sealed record GoalAccountAvailability(Guid AccountId, string Balance, string Reserved, string Available);

public interface IGoalRepository
{
    Task<List<GoalView>> ListAsync(Guid householdId, Guid memberId, DateOnly today, CancellationToken ct);
    Task<List<GoalAccountAvailability>> AccountAvailabilityAsync(Guid householdId, Guid memberId, DateOnly today, CancellationToken ct);
    Task<Goal?> GetVisibleAsync(Guid householdId, Guid memberId, Guid goalId, CancellationToken ct);
    Task<GoalContribution?> GetContributionAsync(Guid transferId, CancellationToken ct);
    Task LockTransferAsync(Guid householdId, Guid transferId, CancellationToken ct);
    Task<Account?> LockAccountAsync(Guid householdId, Guid accountId, CancellationToken ct);
    Task<decimal> ReservedInAccountAsync(Guid householdId, Guid accountId, DateOnly today, CancellationToken ct);
    Task<GoalAllocation?> GetAllocationAsync(Guid householdId, Guid goalId, Guid allocationId, CancellationToken ct);
    Task<GoalPurchase?> GetPurchaseAsync(Guid transactionId, CancellationToken ct);
    Task<decimal> ReservedForGoalAccountAsync(Guid householdId, Guid goalId, Guid accountId, DateOnly today, CancellationToken ct);
    void Add(Goal goal);
    void Add(GoalContribution contribution);
    void Add(GoalAllocation allocation);
    void Add(GoalPurchase purchase);
    void Remove(GoalContribution contribution);
    void Remove(GoalAllocation allocation);
    void Remove(GoalPurchase purchase);
    void Remove(Goal goal);
}

public sealed class GoalsHandler(ICurrentUser actor, IHouseholdRepository households, IGoalRepository goals,
    ITransferRepository transfers, ITransactionRepository transactions, IAccountBalanceReader balances,
    IUnitOfWork unit, TimeProvider clock)
{
    private async Task<(Household Household, HouseholdMember Member)> MembershipAsync(Guid householdId, CancellationToken ct)
    {
        var userId = actor.UserId ?? throw new AuthenticationFailedException();
        var household = await households.GetByIdForUserAsync(householdId, userId, ct)
            ?? throw new NotFoundException("household", householdId);
        if (!household.IsFinancialSetupCompleted) throw new OnboardingRequiredException();
        return (household, household.Members.Single(x => x.UserId == userId && x.LeftAtUtc == null));
    }

    public async Task<List<GoalView>> ListAsync(Guid householdId, DateOnly today, CancellationToken ct)
    {
        var (_, member) = await MembershipAsync(householdId, ct);
        return await goals.ListAsync(householdId, member.Id, today, ct);
    }

    public async Task<List<GoalAccountAvailability>> AccountAvailabilityAsync(Guid householdId, CancellationToken ct)
    {
        var (_, member) = await MembershipAsync(householdId, ct);
        return await goals.AccountAvailabilityAsync(householdId, member.Id,
            DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime), ct);
    }

    public async Task<Guid> CreateAsync(Guid householdId, bool personal, string name, string? description,
        string currency, decimal target, DateOnly? date, CancellationToken ct)
    {
        var (_, member) = await MembershipAsync(householdId, ct);
        if (!CurrencyCode.IsSupported(currency)) throw new BusinessRuleException("unsupported_currency", "Validation_CurrencyInvalid");
        ValidateDetails(name, description, target, date);
        var goal = Goal.Create(householdId, personal ? member.Id : null, name, description,
            CurrencyCode.From(currency), target, date, clock.GetUtcNow());
        goals.Add(goal);
        await unit.SaveChangesAsync(ct);
        return goal.Id;
    }

    public async Task UpdateAsync(Guid householdId, Guid goalId, string name, string? description,
        decimal target, DateOnly? date, DateTimeOffset version, CancellationToken ct)
    {
        var (_, member) = await MembershipAsync(householdId, ct);
        var goal = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        if (goal.UpdatedAt != version) throw new ConflictException("goal_changed", "Error_GoalChanged");
        ValidateDetails(name, description, target, date);
        goal.Update(name, description, target, date, clock.GetUtcNow());
        await unit.SaveChangesAsync(ct);
    }

    public async Task DeleteAsync(Guid householdId, Guid goalId, DateTimeOffset version, CancellationToken ct)
    {
        var (_, member) = await MembershipAsync(householdId, ct);
        var goal = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        if (goal.UpdatedAt != version) throw new ConflictException("goal_changed", "Error_GoalChanged");
        goals.Remove(goal); // Cascades only the earmarks; transfer records are preserved.
        await unit.SaveChangesAsync(ct);
    }

    public async Task SetContributionAsync(Guid householdId, Guid goalId, Guid transferId,
        DateTimeOffset version, bool link, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MembershipAsync(householdId, ct);
        var goal = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        await goals.LockTransferAsync(householdId, transferId, ct);
        var transfer = await transfers.GetForUpdateAsync(householdId, member.Id, transferId, ct)
            ?? throw new NotFoundException("transfer", transferId);
        if (transfer.UpdatedAt != version)
            throw new ConflictException("transfer_changed", "Error_TransferChanged");
        var existing = await goals.GetContributionAsync(transferId, ct);
        if (link)
        {
            var accounts = await transfers.GetLockedAccountsAsync(householdId, transfer.SourceAccountId,
                transfer.DestinationAccountId, ct);
            var destination = accounts.SingleOrDefault(x => x.Id == transfer.DestinationAccountId);
            if (transfer.VoidedAt is not null || transfer.OccurredOn > DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime)
                || transfer.GoalAccountId is not null || existing is not null
                || destination is null || destination.Status != AccountStatus.Active
                || transfer.DestinationCurrency != goal.Currency
                || goal.OwnerHouseholdMemberId is null && destination.Visibility != AccountVisibility.Household
                || goal.OwnerHouseholdMemberId is not null
                    && (destination.Visibility != AccountVisibility.Private
                        || !destination.Owners.Any(x => x.HouseholdMemberId == member.Id)))
                throw new ConflictException("goal_contribution_changed", "Error_TransferChanged");
            var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
            var current = await balances.GetCurrentBalancesAsync(householdId, member.Id,
                [transfer.DestinationAccountId], today, ct);
            var reserved = await goals.ReservedInAccountAsync(householdId, transfer.DestinationAccountId, today, ct);
            if (!current.TryGetValue(transfer.DestinationAccountId, out var balance)
                || transfer.ReceivedAmount > Math.Max(0m, balance - reserved))
                throw new ConflictException("goal_allocation_exceeds_balance", "Error_GoalAllocationExceedsBalance");
            goals.Add(GoalContribution.Create(householdId, goalId, transferId));
        }
        else
        {
            if (existing?.GoalId != goalId)
                throw new ConflictException("goal_contribution_changed", "Error_TransferChanged");
            var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
            if (transfer.VoidedAt is null && transfer.OccurredOn <= today &&
                await goals.ReservedForGoalAccountAsync(householdId, goalId, transfer.DestinationAccountId, today, ct)
                    < transfer.ReceivedAmount)
                throw new ConflictException("goal_allocation_used", "Error_GoalAllocationUsed");
            goals.Remove(existing);
        }
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task<Guid> AllocateAsync(Guid householdId, Guid goalId, Guid accountId,
        decimal amount, CancellationToken ct)
    {
        if (!ValidAmount(amount)) throw new BusinessRuleException("goal_amount_invalid", "Validation_TransactionAmountInvalid");
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MembershipAsync(householdId, ct);
        var goal = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        var account = await goals.LockAccountAsync(householdId, accountId, ct)
            ?? throw new NotFoundException("account", accountId);
        if (!AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        if (account.Status != AccountStatus.Active || goal.Currency != account.Currency
            || goal.OwnerHouseholdMemberId is null && account.Visibility != AccountVisibility.Household
            || goal.OwnerHouseholdMemberId is not null &&
                (account.Visibility != AccountVisibility.Private
                    || !account.Owners.Any(x => x.HouseholdMemberId == member.Id)))
            throw new ConflictException("goal_account_invalid", "Error_GoalAccountInvalid");
        var current = await balances.GetCurrentBalancesAsync(householdId, member.Id, [accountId], today, ct);
        var reserved = await goals.ReservedInAccountAsync(householdId, accountId, today, ct);
        if (!current.TryGetValue(accountId, out var balance) || amount > Math.Max(0m, balance - reserved))
            throw new ConflictException("goal_allocation_exceeds_balance", "Error_GoalAllocationExceedsBalance");
        var allocation = GoalAllocation.Create(householdId, goalId, accountId, amount, clock.GetUtcNow());
        goals.Add(allocation);
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return allocation.Id;
    }

    public async Task RemoveAllocationAsync(Guid householdId, Guid goalId, Guid allocationId, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MembershipAsync(householdId, ct);
        _ = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        var allocation = await goals.GetAllocationAsync(householdId, goalId, allocationId, ct)
            ?? throw new NotFoundException("goal_allocation", allocationId);
        var account = await goals.LockAccountAsync(householdId, allocation.AccountId, ct);
        if (account is null || !AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        if (await goals.ReservedForGoalAccountAsync(householdId, goalId, allocation.AccountId, today, ct) < allocation.Amount)
            throw new ConflictException("goal_allocation_used", "Error_GoalAllocationUsed");
        goals.Remove(allocation);
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task LinkPurchaseAsync(Guid householdId, Guid goalId, Guid transactionId,
        decimal amount, DateTimeOffset version, CancellationToken ct)
    {
        if (!ValidAmount(amount)) throw new BusinessRuleException("goal_amount_invalid", "Validation_TransactionAmountInvalid");
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MembershipAsync(householdId, ct);
        var goal = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        var expense = await transactions.GetVisibleByIdAsync(householdId, member.Id, transactionId, ct)
            ?? throw new NotFoundException("transaction", transactionId);
        var account = await goals.LockAccountAsync(householdId, expense.AccountId, ct)
            ?? throw new NotFoundException("account", expense.AccountId);
        if (!AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        if (expense.UpdatedAt != version || await goals.GetPurchaseAsync(transactionId, ct) is not null)
            throw new ConflictException("goal_purchase_changed", "Error_TransactionLinked");
        if (expense.Kind != TransactionKind.Expense || expense.Status != TransactionStatus.Posted
            || expense.OccurredOn > DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime)
            || expense.Currency != goal.Currency || expense.AccountId != account.Id
            || goal.OwnerHouseholdMemberId is null && expense.Visibility != TransactionVisibility.Household
            || goal.OwnerHouseholdMemberId is not null &&
                !account.Owners.Any(x => x.HouseholdMemberId == member.Id)
            || amount <= 0m || amount > expense.Amount || decimal.Round(amount, 4) != amount)
            throw new BusinessRuleException("invalid_goal_purchase", "Validation_TransactionAmountInvalid");
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        var views = await goals.ListAsync(householdId, member.Id, today, ct);
        var view = views.Single(x => x.Id == goalId);
        if (decimal.Parse(view.Remaining, CultureInfo.InvariantCulture) > 0m
            || amount > await goals.ReservedForGoalAccountAsync(householdId, goalId, account.Id, today, ct))
            throw new ConflictException("goal_purchase_unfunded", "Error_GoalPurchaseUnfunded");
        goals.Add(GoalPurchase.Create(householdId, goalId, transactionId, account.Id, amount));
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task UnlinkPurchaseAsync(Guid householdId, Guid goalId, Guid transactionId, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MembershipAsync(householdId, ct);
        _ = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        var purchase = await goals.GetPurchaseAsync(transactionId, ct);
        if (purchase?.HouseholdId != householdId || purchase.GoalId != goalId)
            throw new NotFoundException("goal_purchase", transactionId);
        _ = await transactions.GetVisibleByIdAsync(householdId, member.Id, transactionId, ct)
            ?? throw new NotFoundException("transaction", transactionId);
        var account = await goals.LockAccountAsync(householdId, purchase.AccountId, ct);
        if (account is null || !AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        goals.Remove(purchase);
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    private static bool ValidAmount(decimal amount) => amount > 0m && amount <= 999999999999999.9999m
        && decimal.Round(amount, 4) == amount;

    private static void ValidateDetails(string name, string? description, decimal target, DateOnly? date)
    {
        if (!ValidAmount(target) || string.IsNullOrWhiteSpace(name) || name.Trim().Length > 100
            || description?.Trim().Length > 500 || date is { } due && due == default)
            throw new BusinessRuleException("goal_invalid", "Validation_TransactionAmountInvalid");
    }
}
