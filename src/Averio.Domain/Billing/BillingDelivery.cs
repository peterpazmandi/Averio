namespace Averio.Domain.Billing;

// Persist before any remote call. An ambiguous outcome must not release the household's reservation.
public sealed class BillingCheckout
{
    private BillingCheckout() { }
    public Guid Id { get; private set; }
    public Guid HouseholdId { get; private set; }
    public Guid PayerUserId { get; private set; }
    public string HouseholdLabel { get; private set; } = "";
    public string Environment { get; private set; } = "sandbox";
    public string PriceId { get; private set; } = "";
    public int ContractVersion { get; private set; }
    public string? RequestFrontendBaseUrl { get; private set; }
    public string? SessionId { get; private set; }
    public bool Open { get; private set; } = true;
    public bool CancellationRequested { get; private set; }
    public bool RequiresReview { get; private set; }
    public string Status { get; private set; } = "Pending";
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset NextAttemptAt { get; private set; }
    public int Attempts { get; private set; }
    public static BillingCheckout Create(Guid household, Guid payer, string label, string environment, string price, DateTimeOffset now, string? frontendBaseUrl = null)
        => new() { Id = Guid.NewGuid(), HouseholdId = household, PayerUserId = payer, HouseholdLabel = label,
            Environment = environment, PriceId = price, ContractVersion = frontendBaseUrl is null ? 2 : 3, RequestFrontendBaseUrl = frontendBaseUrl, CreatedAt = now, NextAttemptAt = now };
    public void Bind(string session)
    {
        if (SessionId is not null && SessionId != session) throw new InvalidOperationException("Checkout Session changed.");
        SessionId = session; RequiresReview = false; Status = "Pending";
    }
    public void Cancel(DateTimeOffset now) { CancellationRequested = true; NextAttemptAt = now; }
    public void Close(string status) { Open = false; Status = status; }
    public void Review() { RequiresReview = true; Status = "NeedsReview"; }
    public void Defer(DateTimeOffset now)
    {
        Attempts++; NextAttemptAt = now.AddSeconds(Math.Min(3600, 15 * Math.Pow(2, Math.Min(Attempts, 8))));
    }
}

// No raw payload, customer addresses, payment instruments or provider responses are retained.
public sealed class BillingWebhook
{
    private BillingWebhook() { }
    public string Environment { get; private set; } = "sandbox";
    public string EventId { get; private set; } = "";
    public DateTimeOffset ReceivedAt { get; private set; }
    public DateTimeOffset NextAttemptAt { get; private set; }
    public DateTimeOffset? ProcessedAt { get; private set; }
    public int Attempts { get; private set; }
    public static BillingWebhook Create(string environment, string id, DateTimeOffset now)
        => new() { Environment = environment, EventId = id, ReceivedAt = now, NextAttemptAt = now };
    public void Complete(DateTimeOffset now) => ProcessedAt = now;
    public void Retry(DateTimeOffset now)
    {
        Attempts++; NextAttemptAt = now.AddSeconds(Math.Min(3600, 15 * Math.Pow(2, Math.Min(Attempts, 8))));
    }
}
