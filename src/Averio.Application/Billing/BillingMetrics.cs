using System.Diagnostics.Metrics;

namespace Averio.Application.Billing;

// Aggregate measurements only. No user/household IDs, URLs, invoice or receipt contents.
public static class BillingMetrics
{
    public const string MeterName = "Averio.Billing";
    private static readonly Meter Meter = new(MeterName, "1.0.0");
    private static readonly Counter<long> Funnel = Meter.CreateCounter<long>("averio.billing.funnel", "{event}");
    public static void Record(string stage, string environment) => Funnel.Add(1,
        new KeyValuePair<string, object?>("stage", stage), new KeyValuePair<string, object?>("environment", environment));
}

public interface IBillingUsageReader
{
    Task<int> SuccessfulScansAsync(Guid household, DateTimeOffset start, DateTimeOffset end, CancellationToken ct);
}
