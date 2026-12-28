using Averio.Domain.Billing;
using Averio.Domain.Households;

namespace Averio.Application.Billing;

public sealed class BetaHistory
{
    public Guid? PendingId { get; init; }
    public Guid? RequesterId { get; init; }
    public Guid? EligibleGrantId { get; init; }
}

public sealed record BetaActions(bool CanRequest, Guid? WithdrawId, Guid? SurveyGrant)
{
    public static BetaActions For(BetaHistory history, HouseholdMember member, bool checkoutEnabled,
        HouseholdSubscription? subscription, BillingCheckout? checkout, bool premium, DateTimeOffset now)
    {
        var ended = subscription is null || subscription.Status == SubscriptionStatus.Revoked
            || subscription.Status == SubscriptionStatus.Canceled && !(subscription.AccessUntil() > now);
        var available = !checkoutEnabled && checkout is null && ended;
        var canWithdraw = member.Role == HouseholdRole.Owner || history.RequesterId == member.Id;
        return new(available && !premium && history.PendingId is null,
            canWithdraw ? history.PendingId : null, available ? history.EligibleGrantId : null);
    }
}

public interface IPremiumBeta
{
    Task<BetaHistory> HistoryAsync(Guid household, DateTimeOffset joinedAt, CancellationToken ct);
    Task RequestAsync(Guid household, Guid member, CancellationToken ct);
    Task<bool> WithdrawAsync(Guid household, Guid request, CancellationToken ct);
    Task MarkShownAsync(Guid household, Guid grant, CancellationToken ct);
    Task ReportUsedAsync(Guid household, CancellationToken ct);
}
