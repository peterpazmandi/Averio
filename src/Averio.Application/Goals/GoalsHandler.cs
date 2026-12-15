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
    IReadOnlyList<GoalPurchaseView> Purchases, bool Underfunded,
    string? PlannedMonthlyAmount, DateOnly? EstimatedCompletion, bool? OnTrack,
    IReadOnlyList<GoalActivityView> Activity, IReadOnlyList<GoalAutoRuleView> AutoRules);
public sealed record GoalAllocationView(Guid Id, Guid AccountId, string AccountName, string Amount, bool CanModify);
public sealed record GoalPurchaseView(Guid TransactionId, string Description, DateOnly OccurredOn,
    string Amount, bool IsActive, Guid FundingAccountId, bool Settled, bool HasSettlement);
public sealed record GoalAccountAvailability(Guid AccountId, string Balance, string Reserved,
    string Available, string Committed);
public sealed record GoalActivityView(Guid Id, string Type, string Amount, DateTimeOffset CreatedAt,
    string? AccountName, string? RelatedGoalName, string? ActorName);
public sealed record GoalAutoRuleView(Guid Id, Guid AccountId, string Amount, int DayOfMonth,
    bool Active, DateTimeOffset? LastSkippedAt);

public interface IGoalRepository
{
    Task<List<GoalView>> ListAsync(Guid householdId, Guid memberId, DateOnly today, CancellationToken ct);
    Task<List<GoalAccountAvailability>> AccountAvailabilityAsync(Guid householdId, Guid memberId, DateOnly today, CancellationToken ct);
    Task<Goal?> GetVisibleAsync(Guid householdId, Guid memberId, Guid goalId, CancellationToken ct);
    Task<GoalContribution?> GetContributionAsync(Guid transferId, CancellationToken ct);
    Task LockTransferAsync(Guid householdId, Guid transferId, CancellationToken ct);
    Task<Account?> LockAccountAsync(Guid householdId, Guid accountId, CancellationToken ct);
    Task<decimal> ReservedInAccountAsync(Guid householdId, Guid accountId, DateOnly today, CancellationToken ct);
    Task<Guid?> GetAllocationAccountIdAsync(Guid householdId, Guid goalId, Guid allocationId, CancellationToken ct);
    // Call only after locking the allocation's account in the current transaction.
    Task<GoalAllocation?> GetAllocationForUpdateAsync(Guid householdId, Guid goalId, Guid allocationId, CancellationToken ct);
    Task<GoalPurchase?> GetPurchaseAsync(Guid transactionId, CancellationToken ct);
    Task<GoalAutoAllocationRule?> GetAutoRuleAsync(Guid householdId, Guid goalId, Guid ruleId, CancellationToken ct);
    Task<List<GoalAutoAllocationRule>> DueAutoRulesAsync(DateOnly today, CancellationToken ct);
    Task<bool> AutoAllocationExistsAsync(Guid ruleId, DateOnly period, CancellationToken ct);
    Task<bool> HasPurchaseSettlementAsync(Guid householdId, Guid transferId, CancellationToken ct);
    Task<decimal> SettlementUsedAsync(Guid householdId, Guid transferId, CancellationToken ct, Guid? excludingTransactionId = null);
    Task<HouseholdMember?> GetActiveMemberAsync(Guid householdId, Guid memberId, CancellationToken ct);
    Task<decimal> ReservedForGoalAccountAsync(Guid householdId, Guid goalId, Guid accountId, DateOnly today, CancellationToken ct);
    void Add(Goal goal);
    void Add(GoalContribution contribution);
    void Add(GoalAllocation allocation);
    void Add(GoalPurchase purchase);
    void Add(GoalActivity activity);
    void Add(GoalAutoAllocationRule rule);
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
        string currency, decimal target, DateOnly? date, CancellationToken ct, decimal? plannedMonthly = null)
    {
        var (_, member) = await MembershipAsync(householdId, ct);
        if (!CurrencyCode.IsSupported(currency)) throw new BusinessRuleException("unsupported_currency", "Validation_CurrencyInvalid");
        ValidateDetails(name, description, target, date, plannedMonthly);
        var goal = Goal.Create(householdId, personal ? member.Id : null, name, description,
            CurrencyCode.From(currency), target, date, clock.GetUtcNow(), plannedMonthly);
        goals.Add(goal);
        await unit.SaveChangesAsync(ct);
        return goal.Id;
    }

    public async Task UpdateAsync(Guid householdId, Guid goalId, string name, string? description,
        decimal target, DateOnly? date, DateTimeOffset version, CancellationToken ct, decimal? plannedMonthly = null)
    {
        var (_, member) = await MembershipAsync(householdId, ct);
        var goal = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        if (goal.UpdatedAt != version) throw new ConflictException("goal_changed", "Error_GoalChanged");
        ValidateDetails(name, description, target, date, plannedMonthly);
        goal.Update(name, description, target, date, clock.GetUtcNow(), plannedMonthly);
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
                || await goals.HasPurchaseSettlementAsync(householdId, transferId, ct)
                || destination is null || destination.Status != AccountStatus.Active
                || transfer.DestinationCurrency != goal.Currency
                || goal.OwnerHouseholdMemberId is null && destination.Visibility != AccountVisibility.Household
                || goal.OwnerHouseholdMemberId is not null
                    && (destination.Visibility != AccountVisibility.Private
                        || !destination.Owners.Any(x => x.HouseholdMemberId == member.Id)))
                throw new ConflictException("goal_contribution_changed", "Error_TransferChanged");
            var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
            var current = await balances.GetCurrentBalancesAsync(householdId, member.Id,
                [transfer.SourceAccountId, transfer.DestinationAccountId], today, ct);
            var reserved = await goals.ReservedInAccountAsync(householdId, transfer.DestinationAccountId, today, ct);
            var sourceReserved = await goals.ReservedInAccountAsync(householdId, transfer.SourceAccountId, today, ct);
            if (sourceReserved > 0m && (!current.TryGetValue(transfer.SourceAccountId, out var sourceBalance)
                || sourceReserved > sourceBalance))
                throw new ConflictException("goal_source_reservation_underfunded", "Error_GoalAllocationExceedsBalance");
            if (!current.TryGetValue(transfer.DestinationAccountId, out var balance)
                || transfer.ReceivedAmount > Math.Max(0m, balance - reserved))
                throw new ConflictException("goal_allocation_exceeds_balance", "Error_GoalAllocationExceedsBalance");
            goals.Add(GoalContribution.Create(householdId, goalId, transferId));
            goals.Add(GoalActivity.Create(householdId, goalId, "transfer_linked", transfer.ReceivedAmount,
                clock.GetUtcNow(), member.Id, transferId: transferId));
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
            goals.Add(GoalActivity.Create(householdId, goalId, "transfer_unlinked", -transfer.ReceivedAmount,
                clock.GetUtcNow(), member.Id, transferId: transferId));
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
        goals.Add(GoalActivity.Create(householdId, goalId, "allocated", amount,
            clock.GetUtcNow(), member.Id, accountId));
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
        var accountId = await goals.GetAllocationAccountIdAsync(householdId, goalId, allocationId, ct)
            ?? throw new NotFoundException("goal_allocation", allocationId);
        var account = await goals.LockAccountAsync(householdId, accountId, ct);
        if (account is null || !AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        var allocation = await goals.GetAllocationForUpdateAsync(householdId, goalId, allocationId, ct)
            ?? throw new NotFoundException("goal_allocation", allocationId);
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        if (await goals.ReservedForGoalAccountAsync(householdId, goalId, allocation.AccountId, today, ct) < allocation.Amount)
            throw new ConflictException("goal_allocation_used", "Error_GoalAllocationUsed");
        goals.Remove(allocation);
        goals.Add(GoalActivity.Create(householdId, goalId, "released", -allocation.Amount,
            clock.GetUtcNow(), member.Id, allocation.AccountId));
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task LinkPurchaseAsync(Guid householdId, Guid goalId, Guid transactionId,
        decimal amount, DateTimeOffset version, CancellationToken ct, Guid? fundingAccountId = null)
    {
        if (!ValidAmount(amount)) throw new BusinessRuleException("goal_amount_invalid", "Validation_TransactionAmountInvalid");
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MembershipAsync(householdId, ct);
        var goal = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        var expense = await transactions.GetVisibleByIdAsync(householdId, member.Id, transactionId, ct)
            ?? throw new NotFoundException("transaction", transactionId);
        var sourceId = fundingAccountId ?? expense.AccountId;
        var account = await goals.LockAccountAsync(householdId, sourceId, ct)
            ?? throw new NotFoundException("account", sourceId);
        if (!AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        if (expense.UpdatedAt != version || await goals.GetPurchaseAsync(transactionId, ct) is not null)
            throw new ConflictException("goal_purchase_changed", "Error_TransactionLinked");
        if (expense.Kind != TransactionKind.Expense || expense.Status != TransactionStatus.Posted
            || expense.OccurredOn > DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime)
            || expense.Currency != goal.Currency || account.Currency != goal.Currency
            || account.Status != AccountStatus.Active
            || goal.OwnerHouseholdMemberId is null && account.Visibility != AccountVisibility.Household
            || goal.OwnerHouseholdMemberId is not null && account.Visibility != AccountVisibility.Private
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
        goals.Add(GoalActivity.Create(householdId, goalId, "purchase_linked", -amount,
            clock.GetUtcNow(), member.Id, account.Id, transactionId: transactionId));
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
        goals.Add(GoalActivity.Create(householdId, goalId, "purchase_unlinked", purchase.Amount,
            clock.GetUtcNow(), member.Id, purchase.AccountId, transactionId: transactionId));
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task MoveAsync(Guid householdId, Guid sourceGoalId, Guid targetGoalId,
        Guid allocationId, decimal amount, CancellationToken ct)
    {
        if (sourceGoalId == targetGoalId || !ValidAmount(amount))
            throw new BusinessRuleException("goal_move_invalid", "Validation_TransactionAmountInvalid");
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MembershipAsync(householdId, ct);
        var source = await goals.GetVisibleAsync(householdId, member.Id, sourceGoalId, ct)
            ?? throw new NotFoundException("goal", sourceGoalId);
        var target = await goals.GetVisibleAsync(householdId, member.Id, targetGoalId, ct)
            ?? throw new NotFoundException("goal", targetGoalId);
        var accountId = await goals.GetAllocationAccountIdAsync(householdId, sourceGoalId, allocationId, ct)
            ?? throw new NotFoundException("goal_allocation", allocationId);
        var account = await goals.LockAccountAsync(householdId, accountId, ct)
            ?? throw new NotFoundException("account", accountId);
        if (!AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        var allocation = await goals.GetAllocationForUpdateAsync(householdId, sourceGoalId, allocationId, ct)
            ?? throw new NotFoundException("goal_allocation", allocationId);
        if (source.Currency != target.Currency || target.Currency != account.Currency
            || amount > allocation.Amount
            || target.OwnerHouseholdMemberId is null && account.Visibility != AccountVisibility.Household
            || target.OwnerHouseholdMemberId is not null &&
                (target.OwnerHouseholdMemberId != member.Id || account.Visibility != AccountVisibility.Private))
            throw new ConflictException("goal_move_invalid", "Error_GoalAccountInvalid");
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        if (await goals.ReservedForGoalAccountAsync(householdId, sourceGoalId, account.Id, today, ct) < amount)
            throw new ConflictException("goal_allocation_used", "Error_GoalAllocationUsed");
        if (amount == allocation.Amount) goals.Remove(allocation);
        else allocation.Reduce(amount);
        goals.Add(GoalAllocation.Create(householdId, targetGoalId, account.Id, amount, clock.GetUtcNow()));
        goals.Add(GoalActivity.Create(householdId, sourceGoalId, "moved_out", -amount,
            clock.GetUtcNow(), member.Id, account.Id, targetGoalId));
        goals.Add(GoalActivity.Create(householdId, targetGoalId, "moved_in", amount,
            clock.GetUtcNow(), member.Id, account.Id, sourceGoalId));
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task<Guid> CreateAutoRuleAsync(Guid householdId, Guid goalId, Guid accountId,
        decimal amount, int day, CancellationToken ct)
    {
        if (!ValidAmount(amount) || day is < 1 or > 28)
            throw new BusinessRuleException("goal_auto_rule_invalid", "Validation_TransactionAmountInvalid");
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MembershipAsync(householdId, ct);
        var goal = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        var account = await goals.LockAccountAsync(householdId, accountId, ct)
            ?? throw new NotFoundException("account", accountId);
        if (!AccountAccess.CanModify(account, member)) throw new ForbiddenException();
        if (account.Status != AccountStatus.Active || account.Currency != goal.Currency
            || goal.OwnerHouseholdMemberId is null && account.Visibility != AccountVisibility.Household
            || goal.OwnerHouseholdMemberId is not null && account.Visibility != AccountVisibility.Private)
            throw new ConflictException("goal_account_invalid", "Error_GoalAccountInvalid");
        var rule = GoalAutoAllocationRule.Create(householdId, goalId, accountId, member.Id,
            amount, day, clock.GetUtcNow());
        goals.Add(rule);
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return rule.Id;
    }

    public async Task PauseAutoRuleAsync(Guid householdId, Guid goalId, Guid ruleId, CancellationToken ct)
    {
        var (_, member) = await MembershipAsync(householdId, ct);
        var goal = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        var rule = await goals.GetAutoRuleAsync(householdId, goalId, ruleId, ct)
            ?? throw new NotFoundException("goal_auto_rule", ruleId);
        if (goal.OwnerHouseholdMemberId is not null && rule.OwnerMemberId != member.Id)
            throw new ForbiddenException();
        if (goal.OwnerHouseholdMemberId is null)
        {
            await using var tx = await unit.BeginTransactionAsync(ct);
            var account = await goals.LockAccountAsync(householdId, rule.AccountId, ct);
            if (account is null || account.Visibility != AccountVisibility.Household
                || !AccountAccess.CanModify(account, member)) throw new ForbiddenException();
            rule.Pause();
            await unit.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return;
        }
        rule.Pause();
        await unit.SaveChangesAsync(ct);
    }

    public async Task SetPurchaseSettlementAsync(Guid householdId, Guid goalId, Guid transactionId,
        Guid? transferId, DateTimeOffset? version, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MembershipAsync(householdId, ct);
        _ = await goals.GetVisibleAsync(householdId, member.Id, goalId, ct)
            ?? throw new NotFoundException("goal", goalId);
        var purchase = await goals.GetPurchaseAsync(transactionId, ct);
        if (purchase?.HouseholdId != householdId || purchase.GoalId != goalId)
            throw new NotFoundException("goal_purchase", transactionId);
        var expense = await transactions.GetVisibleByIdAsync(householdId, member.Id, transactionId, ct)
            ?? throw new NotFoundException("transaction", transactionId);
        if (transferId is { } transferToLock)
            await goals.LockTransferAsync(householdId, transferToLock, ct);
        var funding = await goals.LockAccountAsync(householdId, purchase.AccountId, ct)
            ?? throw new NotFoundException("account", purchase.AccountId);
        if (!AccountAccess.CanModify(funding, member)) throw new ForbiddenException();
        if (purchase.AccountId == expense.AccountId)
            throw new ConflictException("goal_settlement_unneeded", "Error_GoalAccountInvalid");
        if (transferId is { } id)
        {
            var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
            var transfer = await transfers.GetForUpdateAsync(householdId, member.Id, id, ct)
                ?? throw new NotFoundException("transfer", id);
            if (version is null || transfer.UpdatedAt != version || transfer.VoidedAt is not null
                || transfer.OccurredOn > today
                || expense.Kind != TransactionKind.Expense || expense.Status != TransactionStatus.Posted
                || expense.OccurredOn > today || expense.Amount <= 0m
                || transfer.SourceAccountId != purchase.AccountId
                || transfer.DestinationAccountId != expense.AccountId
                || transfer.SourceCurrency != funding.Currency || transfer.DestinationCurrency != expense.Currency
                || await goals.GetContributionAsync(id, ct) is not null
                || Math.Min(purchase.Amount, expense.Amount) > transfer.SentAmount
                    - await goals.SettlementUsedAsync(householdId, id, ct, transactionId))
                throw new ConflictException("goal_settlement_invalid", "Error_GoalAccountInvalid");
        }
        if (purchase.SettlementTransferId == transferId) return;
        purchase.SetSettlement(transferId);
        goals.Add(GoalActivity.Create(householdId, goalId,
            transferId is null ? "settlement_unlinked" : "settled", purchase.Amount,
            clock.GetUtcNow(), member.Id, purchase.AccountId, transferId: transferId,
            transactionId: transactionId));
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task ProcessAutoRuleAsync(Guid ruleId, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        var period = new DateOnly(today.Year, today.Month, 1);
        var rule = (await goals.DueAutoRulesAsync(today, ct)).SingleOrDefault(x => x.Id == ruleId);
        if (rule is null) return;
        var account = await goals.LockAccountAsync(rule.HouseholdId, rule.AccountId, ct);
        var member = await goals.GetActiveMemberAsync(rule.HouseholdId, rule.OwnerMemberId, ct);
        var goal = await goals.GetVisibleAsync(rule.HouseholdId, rule.OwnerMemberId, rule.GoalId, ct);
        if (account is null || member is null || goal is null || account.Status != AccountStatus.Active
            || !AccountAccess.CanModify(account, member) || account.Currency != goal.Currency
            || goal.OwnerHouseholdMemberId is null && account.Visibility != AccountVisibility.Household
            || goal.OwnerHouseholdMemberId is not null && account.Visibility != AccountVisibility.Private)
        {
            rule.Pause();
            await unit.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return;
        }
        if (await goals.AutoAllocationExistsAsync(rule.Id, period, ct)) return;
        var view = (await goals.ListAsync(rule.HouseholdId, member.Id, today, ct)).Single(x => x.Id == rule.GoalId);
        var remaining = decimal.Parse(view.Remaining, CultureInfo.InvariantCulture);
        if (remaining <= 0m) { rule.Pause(); await unit.SaveChangesAsync(ct); await tx.CommitAsync(ct); return; }
        var amount = Math.Min(rule.Amount, remaining);
        var balancesNow = await balances.GetCurrentBalancesAsync(rule.HouseholdId, member.Id,
            [rule.AccountId], today, ct);
        var reserved = await goals.ReservedInAccountAsync(rule.HouseholdId, rule.AccountId, today, ct);
        if (!balancesNow.TryGetValue(rule.AccountId, out var balance) || amount > Math.Max(0m, balance - reserved))
        {
            rule.MarkSkipped(clock.GetUtcNow());
            await unit.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return;
        }
        goals.Add(GoalAllocation.Create(rule.HouseholdId, rule.GoalId, rule.AccountId, amount,
            clock.GetUtcNow(), rule.Id, period));
        goals.Add(GoalActivity.Create(rule.HouseholdId, rule.GoalId, "automatic_allocation", amount,
            clock.GetUtcNow(), accountId: rule.AccountId));
        rule.MarkApplied(period);
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    private static bool ValidAmount(decimal amount) => amount > 0m && amount <= 999999999999999.9999m
        && decimal.Round(amount, 4) == amount;

    private static void ValidateDetails(string name, string? description, decimal target, DateOnly? date,
        decimal? plannedMonthly = null)
    {
        if (!ValidAmount(target) || string.IsNullOrWhiteSpace(name) || name.Trim().Length > 100
            || description?.Trim().Length > 500 || date is { } due && due == default
            || plannedMonthly is { } planned && !ValidAmount(planned))
            throw new BusinessRuleException("goal_invalid", "Validation_TransactionAmountInvalid");
    }
}
