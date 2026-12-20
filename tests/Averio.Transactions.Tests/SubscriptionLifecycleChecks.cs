using Averio.Domain.Billing;

internal static class SubscriptionLifecycleChecks
{
    public static void Run()
    {
        var now = new DateTimeOffset(2026, 12, 16, 0, 0, 0, TimeSpan.Zero);
        var payer = Guid.NewGuid();
        var voluntary = HouseholdSubscription.Create(Guid.NewGuid(), payer, "Home", "sandbox", "resume", "customer", now);
        voluntary.RecordPayment(now.AddMonths(1));
        voluntary.RequestCancellation(now, allowResume: true);
        Check(!voluntary.ObserveRenewalResumed(), "Unconfirmed cancellation cannot be cleared by a stale provider read");
        voluntary.ConfirmCancellation(now);
        Check(voluntary.ObserveRenewalResumed() && voluntary.CancellationRequestedAt is null
            && voluntary.CancellationConfirmedAt is null && voluntary.Status == SubscriptionStatus.Active,
            "Confirmed voluntary cancellation can resume without changing the paid boundary");
        voluntary.RequestCancellation(now, allowResume: true);
        voluntary.ConfirmCancellation(now);
        voluntary.RequestCancellation(now.AddMinutes(1));
        Check(!voluntary.ObserveRenewalResumed(), "Owner/departure requirement strengthens an existing voluntary cancellation");
        voluntary.Revoke(now);
        Check(!voluntary.ObserveRenewalResumed(), "Revocation can never be undone by portal renewal");
        var subscription = HouseholdSubscription.Create(Guid.NewGuid(), payer, "Home", "sandbox", "sub", "customer", now);
        Check(subscription.AccessUntil() is null, "Checkout creation grants no access");
        subscription.RecordRenewalFailure(now);
        Check(subscription.AccessUntil() is null, "Failed first payment grants no grace");
        var end = now.AddMonths(1);
        subscription.RecordPayment(end);
        Check(subscription.AccessUntil() == end && subscription.Status == SubscriptionStatus.Active, "Verified paid period");
        subscription.RecordRenewalFailure(end);
        Check(subscription.AccessUntil() == end.AddDays(7), "Seven-day renewal grace");
        subscription.RecordRenewalFailure(end.AddDays(3));
        Check(subscription.AccessUntil() == end.AddDays(7), "Retries cannot extend grace");
        subscription.RecordPayment(end.AddMonths(1));
        subscription.RecordRenewalFailure(end);
        Check(subscription.Status == SubscriptionStatus.Active, "Stale failure cannot revoke renewed payment");
        subscription.RequestCancellation(now.AddDays(1));
        subscription.RequestCancellation(now.AddDays(2));
        Check(subscription.CancellationRequestedAt == now.AddDays(1) && subscription.CancellationConfirmedAt is null,
            "Cancellation intent is idempotent and distinct from provider confirmation");
        subscription.ConfirmCancellation(now.AddDays(3));
        Check(subscription.AccessUntil() == end.AddMonths(1) && subscription.PayerUserId == payer,
            "Cancellation preserves paid access and payer identity");
        Reject(() => subscription.Retire(end), "Cannot replace while paid access remains");
        subscription.Retire(end.AddMonths(1));
        Check(subscription.AccessUntil() is null && !subscription.IsCurrent, "Boundary permits resubscription without losing history");
        var revoked = HouseholdSubscription.Create(Guid.NewGuid(), payer, "Home", "sandbox", "refund", "customer", now);
        revoked.RecordPayment(end); revoked.Revoke(now);
        Check(revoked.AccessUntil() is null, "Full refund/revocation stops paid access");
        Reject(() => revoked.RecordPayment(end.AddMonths(1)), "Stale payment cannot reactivate revoked purchase");
        Reject(() => revoked.Retire(now), "Refund cannot release duplicate-subscription guard before cancellation confirmation");
        revoked.ConfirmCancellation(now);
        revoked.Retire(now);
        var manager = HouseholdBillingManager.Create(subscription.HouseholdId, now);
        var member = Guid.NewGuid();
        manager.Nominate(member, now);
        Reject(() => manager.Accept(payer, now), "Only nominee can accept");
        manager.Accept(member, now);
        Check(manager.ManagerUserId == member && subscription.PayerUserId == payer, "Consent never transfers an existing purchase");
        manager.Depart(member, now);
        Check(manager.ManagerUserId is null && subscription.PayerUserId == payer, "Departure clears household authority only");
    }
    private static void Check(bool success, string message) { if (!success) throw new Exception(message); }
    private static void Reject(Action action, string message)
    { try { action(); } catch (InvalidOperationException) { return; } throw new Exception(message); }
}
