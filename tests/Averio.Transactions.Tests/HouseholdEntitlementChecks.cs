using Averio.Application.Entitlements;
using Averio.Application.Receipts;

internal static class HouseholdEntitlementChecks
{
    public static void Run()
    {
        var household = Guid.NewGuid();
        var other = Guid.NewGuid();
        var now = new DateTimeOffset(2026, 12, 16, 12, 0, 0, TimeSpan.Zero);
        var clock = new Clock(now);
        var grants = new HouseholdEntitlementOptions();
        var receipts = new ReceiptOptions { FreeMonthlyLimit = 10, PaidMonthlyLimit = 1 };
        IHouseholdEntitlements access = new HouseholdEntitlements(grants, receipts, clock);
        Check(!access.Get(household).Premium && access.Get(household).ReceiptMonthlyLimit == 10, "Free by default");
        grants.PremiumHouseholds[household] = now.AddHours(1);
        var premium = access.Get(household);
        Check(premium.Premium && premium.PremiumUntil == now.AddHours(1)
            && premium.ReceiptMonthlyLimit is null, "Timed household Premium includes unlimited receipts");
        Check(premium.Allows(HouseholdCapabilities.Review) && premium.Allows(HouseholdCapabilities.Compare)
            && premium.Allows(HouseholdCapabilities.Forecast) && premium.Allows(HouseholdCapabilities.ReviewReminder),
            "API and Worker capabilities agree");
        Check(!access.Get(other).Premium && access.Get(other).ReceiptMonthlyLimit == 10, "No cross-household access");
        clock.Now = now.AddHours(1);
        Check(!access.Get(household).Premium && access.Get(household).Capabilities.Count == 0
            && access.Get(household).ReceiptMonthlyLimit == 10, "Exclusive expiry boundary restores Free");
        receipts.PaidHouseholds[household] = clock.Now.AddHours(1);
        Check(!access.Get(household).Premium && access.Get(household).ReceiptMonthlyLimit is null
            && !access.Get(household).Allows(HouseholdCapabilities.Review), "Receipt-only legacy grant cannot unlock Statistics");
        grants.LegacyStatisticsHouseholds.Add(other);
        Check(access.Get(other).Premium && access.Get(other).ReceiptMonthlyLimit is null
            && access.Get(other).PremiumUntil is null, "Explicit Statistics beta grants remain compatible");
        receipts.Enabled = false;
        Check(!receipts.Enabled && access.Get(other).ReceiptMonthlyLimit is null, "Entitlements do not enable disabled infrastructure");
        Check(!access.Get(Guid.Empty).Premium && access.Get(Guid.Empty).ReceiptMonthlyLimit == 10, "Empty household never receives Premium");
    }
    private sealed class Clock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }
    private static void Check(bool success, string message)
    { if (!success) throw new InvalidOperationException(message); }
}
