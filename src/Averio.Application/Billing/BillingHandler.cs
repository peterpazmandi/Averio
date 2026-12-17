using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Domain.Billing;
using Averio.Domain.Households;

namespace Averio.Application.Billing;

public sealed class BillingOptions
{
    public string Environment { get; set; } = "sandbox";
}
public sealed record HouseholdBillingView(string Status, DateTimeOffset? AccessUntil,
    bool CancellationRequested, bool CancellationConfirmed, bool CanManageBilling,
    bool CanRequestCancellation, Guid? ManagerUserId, Guid? NomineeUserId, Guid Version, Guid? PayerUserId, Guid? SubscriptionId);

public interface IHouseholdBillingRepository
{
    Task<HouseholdBillingManager?> ManagerAsync(Guid household, CancellationToken ct);
    Task<HouseholdSubscription?> CurrentAsync(Guid household, string environment, CancellationToken ct);
    void Add(HouseholdBillingManager manager);
    Task<IReadOnlyList<HouseholdSubscription>> PurchasesAsync(Guid payer, string environment, int skip, CancellationToken ct);
    Task<HouseholdSubscription?> PurchaseAsync(Guid id, Guid payer, CancellationToken ct);
    Task LockHouseholdAsync(Guid household, CancellationToken ct);
}

public sealed class BillingHandler(ICurrentUser actor, IHouseholdRepository households,
    IHouseholdBillingRepository billing, BillingOptions options, IUnitOfWork unit, TimeProvider clock)
{
    private async Task<(Household Household, HouseholdMember Member)> MemberAsync(Guid id, CancellationToken ct)
    {
        var user = actor.UserId ?? throw new AuthenticationFailedException();
        var household = await households.GetByIdForUserAsync(id, user, ct) ?? throw new NotFoundException("household", id);
        if (!household.IsFinancialSetupCompleted) throw new OnboardingRequiredException();
        return (household, household.Members.Single(x => x.UserId == user && x.LeftAtUtc is null));
    }
    private static void Version(HouseholdBillingManager? manager, Guid expected)
    {
        if ((manager?.Version ?? Guid.Empty) != expected) throw Changed();
    }
    private static ConflictException Changed() => new("billing_changed", "Error_BillingChanged");

    public async Task<HouseholdBillingView> GetAsync(Guid householdId, CancellationToken ct)
    {
        var (_, member) = await MemberAsync(householdId, ct);
        var manager = await billing.ManagerAsync(householdId, ct);
        var subscription = await billing.CurrentAsync(householdId, options.Environment, ct);
        var payer = subscription?.PayerUserId == actor.UserId;
        var activeManager = manager?.ManagerUserId == actor.UserId;
        // A new manager never receives an old payer's customer, invoices or card rights.
        var canManage = subscription is null ? activeManager : payer;
        var administrator = member.Role == HouseholdRole.Owner || payer || activeManager;
        var canRequestCancellation = subscription is { IsCurrent: true, CancellationRequestedAt: null }
            && subscription.Status is not (SubscriptionStatus.Canceled or SubscriptionStatus.Revoked)
            && (payer || member.Role == HouseholdRole.Owner);
        return new(subscription?.Status.ToString() ?? "Free", subscription?.AccessUntil(),
            subscription?.CancellationRequestedAt.HasValue ?? false,
            subscription?.CancellationConfirmedAt.HasValue ?? false, canManage,
            canRequestCancellation,
            administrator ? manager?.ManagerUserId : null,
            administrator || manager?.NomineeUserId == actor.UserId ? manager?.NomineeUserId : null,
            manager?.Version ?? Guid.Empty, payer ? subscription?.PayerUserId : null,
            administrator ? subscription?.Id : null);
    }

    public async Task NominateAsync(Guid householdId, Guid memberId, Guid expectedVersion, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (household, member) = await MemberAsync(householdId, ct); // transaction takes the household lock
        if (member.Role != HouseholdRole.Owner) throw new ForbiddenException();
        var nominee = household.Members.SingleOrDefault(x => x.Id == memberId && x.LeftAtUtc is null)
            ?? throw new NotFoundException("member", memberId);
        var manager = await billing.ManagerAsync(householdId, ct);
        Version(manager, expectedVersion);
        if (manager is null) { manager = HouseholdBillingManager.Create(householdId, clock.GetUtcNow()); billing.Add(manager); }
        manager.Nominate(nominee.UserId, clock.GetUtcNow());
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task AcceptAsync(Guid householdId, Guid expectedVersion, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        await MemberAsync(householdId, ct);
        var manager = await billing.ManagerAsync(householdId, ct);
        Version(manager, expectedVersion);
        if (manager is null || manager.NomineeUserId != actor.UserId) throw new ForbiddenException();
        manager.Accept(actor.UserId!.Value, clock.GetUtcNow());
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task RequestCancellationAsync(Guid householdId, Guid subscriptionId, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MemberAsync(householdId, ct);
        var subscription = await billing.CurrentAsync(householdId, options.Environment, ct)
            ?? throw new NotFoundException("subscription", householdId);
        if (subscription.PayerUserId != actor.UserId && member.Role != HouseholdRole.Owner) throw new ForbiddenException();
        if (subscription.Id != subscriptionId) throw Changed();
        subscription.RequestCancellation(clock.GetUtcNow());
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }
}
