using Averio.Application.Identity;
using Averio.Application.Receipts;
using Averio.Application.Entitlements;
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
    bool CanRequestCancellation, Guid? ManagerUserId, Guid? NomineeUserId, Guid Version, Guid? PayerUserId, Guid? SubscriptionId,
    bool Premium, DateTimeOffset? PremiumUntil, int? ReceiptMonthlyLimit, bool CheckoutEnabled, string BillingEnvironment,
    bool CanNominate, bool CanAccept, bool IsBillingManager, bool CanStartCheckout, bool CanOpenPortal,
    string? ManagerDisplayName, string? NomineeDisplayName, DateTimeOffset? PaidThrough,
    Guid? CurrentCheckoutId, string? CurrentCheckoutStatus, int SuccessfulReceiptScans,
    DateTimeOffset ReceiptUsageMonth, int ReceiptDailyUploadLimit, bool ReceiptScanningEnabled, bool PremiumInterestRegistered,
    bool PremiumBetaRequested, bool CanRegisterPremiumInterest, bool CanRequestPremiumBeta,
    Guid? WithdrawableBetaRequestId, bool PremiumInterestDeclined);

public interface IHouseholdBillingRepository
{
    Task<HouseholdBillingManager?> ManagerAsync(Guid household, CancellationToken ct);
    Task<HouseholdSubscription?> CurrentAsync(Guid household, string environment, CancellationToken ct);
    void Add(HouseholdBillingManager manager);
    Task<BillingCheckout?> OpenCheckoutAsync(Guid household, string environment, CancellationToken ct);
    Task<IReadOnlyList<HouseholdSubscription>> PurchasesAsync(Guid payer, string environment, int skip, CancellationToken ct);
    Task<HouseholdSubscription?> PurchaseAsync(Guid id, Guid payer, CancellationToken ct);
    Task LockHouseholdAsync(Guid household, CancellationToken ct);
}

public sealed class BillingHandler(ICurrentUser actor, IHouseholdRepository households,
    IHouseholdBillingRepository billing, BillingOptions options, IUnitOfWork unit, TimeProvider clock, IHouseholdEntitlements entitlements, StripeOptions stripe, IIdentityService identity,
    IBillingUsageReader usage, ReceiptOptions receipts, IPremiumBeta beta)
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
        var (household, member) = await MemberAsync(householdId, ct);
        var manager = await billing.ManagerAsync(householdId, ct);
        var subscription = await billing.CurrentAsync(householdId, options.Environment, ct);
        var payer = subscription?.PayerUserId == actor.UserId;
        var activeManager = manager?.ManagerUserId == actor.UserId;
        var access = await entitlements.GetAsync(householdId, ct);
        var checkout = await billing.OpenCheckoutAsync(householdId, options.Environment, ct);
        var history = await beta.HistoryAsync(householdId, member.JoinedAtUtc, ct);
        var actions = BetaActions.For(history, member, stripe.Enabled, subscription, checkout, access.Premium, clock.GetUtcNow());
        var month = ReceiptOptions.MonthStart(clock.GetUtcNow());
        async Task<string?> NameAsync(Guid? user) => user.HasValue && household.Members.Any(x => x.UserId == user && x.LeftAtUtc is null)
            ? (await identity.FindByIdAsync(user.Value, ct))?.DisplayName : null;
        var canReplace = subscription is null || subscription.CancellationConfirmedAt.HasValue
            && (subscription.AccessUntil() is null || subscription.AccessUntil() <= clock.GetUtcNow());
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
            administrator ? subscription?.Id : null,
            access.Premium, access.PremiumUntil, access.ReceiptMonthlyLimit, stripe.Enabled, options.Environment,
            member.Role == HouseholdRole.Owner, manager?.NomineeUserId == actor.UserId, activeManager,
            stripe.Enabled && activeManager && canReplace && (checkout is null
                || checkout.PayerUserId == actor.UserId && !checkout.CancellationRequested && !checkout.RequiresReview),
            stripe.Enabled && payer && subscription?.Provider == "stripe",
            await NameAsync(manager?.ManagerUserId),
            administrator || manager?.NomineeUserId == actor.UserId ? await NameAsync(manager?.NomineeUserId) : null,
            subscription?.PaidThrough,
            checkout is not null && checkout.PayerUserId == actor.UserId ? checkout.Id : null,
            checkout is not null && checkout.PayerUserId == actor.UserId ? checkout.Status : null,
            await usage.SuccessfulScansAsync(householdId, month, month.AddMonths(1), ct), month, receipts.DailyUploadLimit, receipts.Enabled,
            member.PremiumInterestAt.HasValue,
            history.PendingId.HasValue, actions.SurveyGrant.HasValue, actions.CanRequest,
            actions.WithdrawId, member.PremiumInterestDeclinedAt.HasValue);
    }

    public async Task RecordEngagementAsync(Guid householdId, string stage, CancellationToken ct, Guid? requestId = null)
    {
        if (stage == "premium_question_shown")
        {
            // Optional measurement never takes the household write lock or changes access.
            var (_, viewer) = await MemberAsync(householdId, ct);
            if (!stripe.Enabled && (await beta.HistoryAsync(householdId, viewer.JoinedAtUtc, ct)).EligibleGrantId is Guid grant)
                await beta.MarkShownAsync(householdId, grant, ct);
            return;
        }
        if (stage is "premium_beta_requested" or "premium_beta_withdrawn" or "premium_interest"
            or "premium_interest_declined" or "premium_interest_withdrawn")
        {
            await using var tx = await unit.BeginTransactionAsync(ct);
            var (_, member) = await MemberAsync(householdId, ct);
            var history = await beta.HistoryAsync(householdId, member.JoinedAtUtc, ct);
            var actions = BetaActions.For(history, member, stripe.Enabled,
                await billing.CurrentAsync(householdId, options.Environment, ct),
                await billing.OpenCheckoutAsync(householdId, options.Environment, ct),
                (await entitlements.GetAsync(householdId, ct)).Premium, clock.GetUtcNow());
            switch (stage)
            {
                case "premium_beta_requested":
                    if (history.PendingId.HasValue) break;
                    if (!actions.CanRequest) throw Changed();
                    await beta.RequestAsync(householdId, member.Id, ct);
                    break;
                case "premium_beta_withdrawn":
                    if (!requestId.HasValue || requestId != history.PendingId) throw Changed();
                    if (requestId != actions.WithdrawId) throw new ForbiddenException();
                    if (!await beta.WithdrawAsync(householdId, requestId.Value, ct)) throw Changed();
                    break;
                case "premium_interest":
                case "premium_interest_declined":
                    if (actions.SurveyGrant is not Guid grantId) throw Changed();
                    member.SetPremiumInterest(stage == "premium_interest", clock.GetUtcNow());
                    await beta.MarkShownAsync(householdId, grantId, ct);
                    break;
                case "premium_interest_withdrawn":
                    member.SetPremiumInterest(null, clock.GetUtcNow());
                    break;
            }
            await unit.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return;
        }

        await MemberAsync(householdId, ct);
        if (stage is not ("upgrade_viewed" or "benefit_preview")) throw new NotFoundException("billing-event", stage);
        BillingMetrics.Record(stage, options.Environment);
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
        BillingMetrics.Record("manager_nominated", options.Environment);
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
        BillingMetrics.Record("manager_accepted", options.Environment);
    }

    public async Task RequestCancellationAsync(Guid householdId, Guid subscriptionId, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var (_, member) = await MemberAsync(householdId, ct);
        var subscription = await billing.CurrentAsync(householdId, options.Environment, ct)
            ?? throw new NotFoundException("subscription", householdId);
        if (subscription.PayerUserId != actor.UserId && member.Role != HouseholdRole.Owner) throw new ForbiddenException();
        if (subscription.Id != subscriptionId) throw Changed();
        var firstRequest = subscription.CancellationRequestedAt is null;
        subscription.RequestCancellation(clock.GetUtcNow(), allowResume: subscription.PayerUserId == actor.UserId);
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if (firstRequest) BillingMetrics.Record("cancellation_requested", options.Environment);
    }
}
