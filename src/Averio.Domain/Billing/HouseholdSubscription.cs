namespace Averio.Domain.Billing;

public enum SubscriptionStatus { Pending, Active, PastDue, Canceled, Revoked }

// Only verified provider integration may call payment/lifecycle methods. Never bind this entity from HTTP.
public sealed class HouseholdSubscription
{
    private HouseholdSubscription() { }
    public Guid Id { get; private set; }
    public Guid HouseholdId { get; private set; }
    public Guid PayerUserId { get; private set; }
    public string HouseholdLabel { get; private set; } = "";
    public string Environment { get; private set; } = "sandbox";
    public string Provider { get; private set; } = "stripe";
    public string ProviderSubscriptionId { get; private set; } = "";
    public string ProviderCustomerId { get; private set; } = "";
    public SubscriptionStatus Status { get; private set; }
    public bool IsCurrent { get; private set; } = true;
    public DateTimeOffset? PaidThrough { get; private set; }
    public DateTimeOffset? FirstUnpaidRenewalAt { get; private set; }
    public DateTimeOffset? CancellationRequestedAt { get; private set; }
    public DateTimeOffset? CancellationConfirmedAt { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset NextSyncAt { get; private set; }
    public void ScheduleSync(DateTimeOffset next) => NextSyncAt = next;
    public Guid Version { get; private set; } = Guid.NewGuid();

    public static HouseholdSubscription Create(Guid household, Guid payer, string householdLabel, string environment,
        string subscriptionId, string customerId, DateTimeOffset now)
    {
        if (household == Guid.Empty || payer == Guid.Empty || environment is not ("sandbox" or "production"))
            throw new ArgumentException("Invalid subscription identity or environment.");
        ArgumentException.ThrowIfNullOrWhiteSpace(householdLabel);
        ArgumentException.ThrowIfNullOrWhiteSpace(subscriptionId);
        ArgumentException.ThrowIfNullOrWhiteSpace(customerId);
        if (householdLabel.Length > 200) throw new ArgumentOutOfRangeException(nameof(householdLabel));
        if (subscriptionId.Length > 100 || customerId.Length > 100) throw new ArgumentOutOfRangeException(nameof(subscriptionId));
        return new() { Id = Guid.NewGuid(), HouseholdId = household, PayerUserId = payer,
            HouseholdLabel = householdLabel, Environment = environment, ProviderSubscriptionId = subscriptionId,
            ProviderCustomerId = customerId, CreatedAt = now, NextSyncAt = now };
    }

    public DateTimeOffset? AccessUntil()
    {
        if (!IsCurrent || Status is SubscriptionStatus.Pending or SubscriptionStatus.Revoked || PaidThrough is null) return null;
        return Status == SubscriptionStatus.PastDue && FirstUnpaidRenewalAt is { } failed
            ? (PaidThrough > failed.AddDays(7) ? PaidThrough : failed.AddDays(7)) : PaidThrough;
    }

    public void RecordPayment(DateTimeOffset paidThrough)
    {
        if (!IsCurrent || Status == SubscriptionStatus.Revoked || paidThrough <= CreatedAt)
            throw new InvalidOperationException("Subscription cannot be activated.");
        if (PaidThrough is { } previous && paidThrough <= previous) return;
        PaidThrough = paidThrough;
        FirstUnpaidRenewalAt = null;
        Status = CancellationConfirmedAt.HasValue ? SubscriptionStatus.Canceled : SubscriptionStatus.Active;
        Version = Guid.NewGuid();
    }

    // Anchor grace to the unpaid service boundary, never webhook receipt/retry time.
    public void RecordRenewalFailure(DateTimeOffset unpaidPeriodStart)
    {
        if (!IsCurrent || Status is SubscriptionStatus.Revoked or SubscriptionStatus.Canceled || PaidThrough is null) return;
        if (unpaidPeriodStart < PaidThrough) return; // stale failure for an already paid period
        FirstUnpaidRenewalAt ??= PaidThrough;
        Status = SubscriptionStatus.PastDue;
        Version = Guid.NewGuid();
    }

    public void RequestCancellation(DateTimeOffset now)
    {
        if (!IsCurrent || Status == SubscriptionStatus.Revoked || CancellationRequestedAt.HasValue) return;
        CancellationRequestedAt = now;
        NextSyncAt = now;
        Version = Guid.NewGuid();
    }
    public void ConfirmCancellation(DateTimeOffset now)
    {
        if (!IsCurrent) return;
        CancellationConfirmedAt ??= now;
        if (Status != SubscriptionStatus.Revoked) Status = SubscriptionStatus.Canceled;
        Version = Guid.NewGuid();
    }
    public void Revoke(DateTimeOffset now)
    {
        CancellationRequestedAt ??= now;
        Status = SubscriptionStatus.Revoked;
        NextSyncAt = now;
        Version = Guid.NewGuid();
    }
    public void Retire(DateTimeOffset now)
    {
        if (AccessUntil() is { } until && until > now) throw new InvalidOperationException("Paid access remains.");
        if (CancellationConfirmedAt is null)
            throw new InvalidOperationException("Confirm cancellation before replacing a subscription.");
        IsCurrent = false;
        Version = Guid.NewGuid();
    }
}
