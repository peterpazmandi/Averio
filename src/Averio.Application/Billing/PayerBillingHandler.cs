using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Domain.Billing;

namespace Averio.Application.Billing;

public sealed record PayerPurchaseView(Guid Id, string HouseholdLabel, string Status, string Environment,
    DateTimeOffset? PaidThrough, DateTimeOffset? AccessUntil, bool CancellationRequested,
    bool CancellationConfirmed, bool CanRequestCancellation, bool CanOpenPortal, bool IsCurrent);

// A former payer keeps their purchase administration, never the old household's financial access.
public sealed class PayerBillingHandler(ICurrentUser actor, IHouseholdBillingRepository billing,
    IUnitOfWork unit, TimeProvider clock, BillingOptions options, StripeOptions stripe)
{
    private Guid User => actor.UserId ?? throw new AuthenticationFailedException();
    public async Task<IReadOnlyList<PayerPurchaseView>> ListAsync(int skip, CancellationToken ct)
    {
        if (skip < 0 || skip > 10000) throw new NotFoundException("purchase", skip);
        var purchases = await billing.PurchasesAsync(User, options.Environment, skip, ct);
        return purchases.Select(x => new PayerPurchaseView(x.Id, x.HouseholdLabel,
            x.Status.ToString(), x.Environment, x.PaidThrough, x.AccessUntil(), x.CancellationRequestedAt.HasValue,
            x.CancellationConfirmedAt.HasValue, x.IsCurrent && x.CancellationRequestedAt is null
                && x.Status is not (SubscriptionStatus.Canceled or SubscriptionStatus.Revoked), stripe.Enabled && x.Provider == "stripe", x.IsCurrent)).ToArray();
    }
    public async Task RequestCancellationAsync(Guid id, CancellationToken ct)
    {
        await using var tx = await unit.BeginTransactionAsync(ct);
        var purchase = await billing.PurchaseAsync(id, User, ct);
        if (purchase is null || purchase.Environment != options.Environment) throw new NotFoundException("purchase", id);
        await billing.LockHouseholdAsync(purchase.HouseholdId, ct);
        purchase = await billing.PurchaseAsync(id, User, ct) ?? throw new NotFoundException("purchase", id);
        var firstRequest = purchase.CancellationRequestedAt is null;
        purchase.RequestCancellation(clock.GetUtcNow(), allowResume: true);
        await unit.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        if (firstRequest) BillingMetrics.Record("cancellation_requested", options.Environment);
    }
}
