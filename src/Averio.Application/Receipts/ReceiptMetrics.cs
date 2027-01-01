using System.Diagnostics.Metrics;
using System.Text.Json;
namespace Averio.Application.Receipts;

// Bounded tags only: never include user/household IDs, merchant, image or provider text.
public static class ReceiptMetrics
{
    // Aggregate signal only. Never count the application of discounts as a correction.
    // Missing or legacy review data must never block posting or imply zero changes.
    public static int? PriceChanges(string? draftJson, string? reviewJson)
    {
        if (draftJson == null || reviewJson == null) return null;
        static decimal? Price(string? text) => text?.Length <= 32 && decimal.TryParse(text.Replace(',', '.'),
            System.Globalization.NumberStyles.AllowDecimalPoint | System.Globalization.NumberStyles.AllowLeadingSign,
            System.Globalization.CultureInfo.InvariantCulture, out var value) && value is >= -1e15m and <= 1e15m ? value : null;
        try
        {
            var draft = JsonSerializer.Deserialize<ReceiptDraft>(draftJson);
            using var review = JsonDocument.Parse(reviewJson);
            if (draft?.Lines == null || !review.RootElement.TryGetProperty("items", out var items)) return null;
            var observed = new HashSet<int>();
            var changed = 0;
            foreach (var item in items.EnumerateArray())
            {
                if (!item.TryGetProperty("receiptLineIndex", out var line) || !line.TryGetInt32(out var index)
                    || index < 0 || index >= draft.Lines.Length || draft.Lines[index] is not { Kind: "Item" or "Deposit" } source
                    || Price(source.Amount) is not decimal original || !item.TryGetProperty("amount", out var amount)
                    || Price(amount.GetString()) is not decimal net) continue;
                var discount = item.TryGetProperty("discountAmount", out var field) ? field.GetString() : null;
                if (Price(string.IsNullOrEmpty(discount) ? "0" : discount) is not decimal reduction || !observed.Add(index)) continue;
                if (net - reduction != original) changed++;
            }
            return observed.Count == 0 ? null : changed;
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException) { return null; }
    }

    public const string MeterName = "Averio.Receipts";
    private static readonly Meter Meter = new(MeterName, "1.0.0");
    public static readonly Counter<long> Uploads = Meter.CreateCounter<long>("averio.receipts.uploads", "{upload}");
    public static readonly Counter<long> Extractions = Meter.CreateCounter<long>("averio.receipts.extractions", "{attempt}");
    public static readonly Counter<long> Confirmations = Meter.CreateCounter<long>("averio.receipts.confirmations", "{confirmation}");
    public static readonly Counter<long> Cleanup = Meter.CreateCounter<long>("averio.receipts.cleanup", "{image}");
    public static readonly Counter<long> Accuracy = Meter.CreateCounter<long>("averio.receipts.reconciliation", "{scan}");
    public static readonly Counter<long> Tokens = Meter.CreateCounter<long>("averio.receipts.provider.tokens", "{token}");
    public static readonly Counter<double> EstimatedCost = Meter.CreateCounter<double>("averio.receipts.provider.estimated_cost", "USD");
    public static readonly Histogram<int> PriceCorrections = Meter.CreateHistogram<int>("averio.receipts.review.price_changes", "{item}");
    public static readonly Histogram<double> ProcessingSeconds = Meter.CreateHistogram<double>("averio.receipts.processing.duration", "s");
    public static readonly Histogram<double> QueueAgeSeconds = Meter.CreateHistogram<double>("averio.receipts.queue.age", "s");
}
