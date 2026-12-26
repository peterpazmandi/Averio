using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;

namespace Averio.Application.Billing;

public sealed class StripeOptions
{
    public bool Enabled { get; set; }
    // Existing sandbox installations retain their behavior. Production must explicitly opt in.
    public bool? NewCheckoutsEnabled { get; set; }
    public bool AllowsNewCheckouts(string environment) => Enabled && (NewCheckoutsEnabled ?? environment == "sandbox");
    public string ApiKey { get; set; } = "";
    public string WebhookSecret { get; set; } = "";
    public string MonthlyPriceId { get; set; } = "";
    public string PortalConfigurationId { get; set; } = "";
    public string FrontendBaseUrl { get; set; } = "";
}

/// <summary>A durable checkout attempt. Only the original payer can read its hosted URL.</summary>
public sealed record BillingCheckoutView(Guid Id, string Status, string? CheckoutUrl, Guid HouseholdId);
/// <summary>A short-lived, self-only hosted billing portal URL.</summary>
public sealed record BillingPortalView(string Url);

public interface IStripeBilling
{
    Task<BillingCheckoutView> CreateAsync(Guid household, Guid payer, CancellationToken ct);
    Task<BillingCheckoutView> GetAsync(Guid id, Guid payer, CancellationToken ct);
    Task CancelAsync(Guid id, Guid payer, CancellationToken ct);
    Task<BillingPortalView> PortalAsync(Guid purchase, Guid payer, CancellationToken ct);
    Task<bool> ReceiveAsync(byte[] body, string signature, CancellationToken ct);
    Task ProcessAsync(CancellationToken ct);
}

public sealed class StripeCheckoutHandler(ICurrentUser actor, IStripeBilling stripe)
{
    private Guid User => actor.UserId ?? throw new AuthenticationFailedException();
    public Task<BillingCheckoutView> CreateAsync(Guid household, CancellationToken ct) => stripe.CreateAsync(household, User, ct);
    public Task<BillingCheckoutView> GetAsync(Guid id, CancellationToken ct) => stripe.GetAsync(id, User, ct);
    public Task CancelAsync(Guid id, CancellationToken ct) => stripe.CancelAsync(id, User, ct);
    public Task<BillingPortalView> PortalAsync(Guid id, CancellationToken ct) => stripe.PortalAsync(id, User, ct);
}
