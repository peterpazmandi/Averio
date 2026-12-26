using Averio.Application.Receipts;

namespace Averio.Application.Entitlements;

public static class HouseholdCapabilities
{
    public const string Review = "statistics.review";
    public const string Compare = "statistics.compare";
    public const string Forecast = "statistics.forecast";
    public const string Scenarios = "statistics.scenarios";
    public const string ReportExport = "statistics.reportExport";
    public const string ReviewReminder = "statistics.reviewReminder";
    public const string UnlimitedReceipts = "receipts.unlimited";
    public const string PrivateReceiptAccount = "receipts.privateAccount";
}

// Temporary operator grants, replaced by the subscription projection in the billing PR.
// Expiry is exclusive. Never bind this object from an HTTP request.
public sealed class HouseholdEntitlementOptions
{
    public Dictionary<Guid, DateTimeOffset> PremiumHouseholds { get; set; } = [];
    public HashSet<Guid> LegacyStatisticsHouseholds { get; set; } = [];
}

public sealed record HouseholdAccessState(bool Premium, DateTimeOffset? PremiumUntil,
    int? ReceiptMonthlyLimit, IReadOnlyList<string> Capabilities)
{
    public bool Allows(string capability) => Capabilities.Contains(capability);
}

// Internal policy only: callers must authorize active membership and resource visibility first.
// The Worker calls the same policy after selecting active recipients.
public interface IHouseholdEntitlements
{
    Task<HouseholdAccessState> GetAsync(Guid householdId, CancellationToken ct = default);
}

public sealed class HouseholdEntitlements(HouseholdEntitlementOptions options,
    ReceiptOptions receipts, TimeProvider clock) : IHouseholdEntitlements
{
    public Task<HouseholdAccessState> GetAsync(Guid householdId, CancellationToken ct = default)
        => Task.FromResult(Get(householdId));

    public HouseholdAccessState Get(Guid householdId)
    {
        var now = clock.GetUtcNow();
        var legacyPremium = options.LegacyStatisticsHouseholds.Contains(householdId);
        var timedPremium = options.PremiumHouseholds.TryGetValue(householdId, out var until) && until > now;
        var premium = householdId != Guid.Empty && (legacyPremium || timedPremium);
        var receiptGrant = receipts.PaidHouseholds.TryGetValue(householdId, out var receiptUntil) && receiptUntil > now;
        var unlimited = householdId != Guid.Empty && (premium || receiptGrant);
        List<string> capabilities = premium
            ? [HouseholdCapabilities.Review, HouseholdCapabilities.Compare, HouseholdCapabilities.Forecast,
                HouseholdCapabilities.Scenarios, HouseholdCapabilities.ReportExport, HouseholdCapabilities.ReviewReminder,
                HouseholdCapabilities.PrivateReceiptAccount]
            : [];
        if (unlimited) capabilities.Add(HouseholdCapabilities.UnlimitedReceipts);
        return new(premium, premium && !legacyPremium ? until : null,
            unlimited ? null : receipts.FreeMonthlyLimit, capabilities);
    }
}
