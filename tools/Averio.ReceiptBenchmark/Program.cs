using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Globalization;
using System.Text.Json;
using Averio.Application.Receipts;
using Averio.Infrastructure.Receipts;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Configuration;

// Deliberate live execution only; never run from CI. Keep fixtures/results out of Git.
if (args.Length != 3 || args[0] != "--live")
{
    Console.Error.WriteLine("Usage: --live <private-manifest.json> <private-results.json>. This makes billable calls to the selected provider.");
    return 2;
}
var routing = new ReceiptRouting();
new ConfigurationBuilder().AddEnvironmentVariables().Build().GetSection("Receipts").Bind(routing);
// A benchmark must never silently send a private corpus to a second vendor.
if (!string.IsNullOrEmpty(routing.Extraction.FallbackProvider) || !routing.Valid())
{
    Console.Error.WriteLine("Select one valid provider with credentials and model. Unset FallbackProvider.");
    return 2;
}
var provider = routing.Extraction.PrimaryProvider;
var model = provider == "OpenAI" ? routing.OpenAI.Model : routing.Gemini.Model;
var jsonOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = true };
var manifest = Path.GetFullPath(args[1]);
var samples = JsonSerializer.Deserialize<Sample[]>(await File.ReadAllTextAsync(manifest), jsonOptions) ?? [];
if (samples.Length is < 30 or > 50 || new[] { "hu", "de", "en" }.Any(l => samples.Count(s => s.Language == l) < 10)
    || samples.Select(s => s.Id).Distinct().Count() != samples.Length
    || samples.Any(s => string.IsNullOrWhiteSpace(s.Id) || !new[] { "hu", "de", "en" }.Contains(s.Language)
        || string.IsNullOrWhiteSpace(s.Image) || !File.Exists(Path.Combine(Path.GetDirectoryName(manifest)!, s.Image))
        || !DateOnly.TryParseExact(s.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)
        || !new[] { "HUF", "EUR", "USD" }.Contains(s.Currency) || !Amount(s.Total, out var total) || total <= 0))
{
    Console.Error.WriteLine("Require 30–50 unique samples, at least 10 per HU/DE/EN, existing images and verified date/currency/positive total labels.");
    return 2;
}
using var http = ReceiptTimeouts.CreateProviderClient();
var extractor = new GeminiReceiptExtractor(http, Options.Create(routing.Gemini), configuration: Options.Create(routing));
var normalizer = new ReceiptImageNormalizer();
long tokens = 0;
double? estimatedUsd = null;
using var listener = new MeterListener();
listener.InstrumentPublished = (instrument, l) => {
    if (instrument.Meter.Name == ReceiptMetrics.MeterName && instrument.Name is "averio.receipts.provider.tokens" or "averio.receipts.provider.estimated_cost") l.EnableMeasurementEvents(instrument);
};
listener.SetMeasurementEventCallback<long>((_, value, _, _) => Interlocked.Add(ref tokens, value));
listener.SetMeasurementEventCallback<double>((_, value, _, _) => estimatedUsd = (estimatedUsd ?? 0) + value);
listener.Start();
var results = new List<Result>();
foreach (var sample in samples)
{
    var start = Stopwatch.GetTimestamp();
    var before = tokens;
    estimatedUsd = null;
    var result = new Result(sample.Id, sample.Language, false, false, false, 0, 0, "failed", sample.Rows?.Length);
    try
    {
        using var timeout = ReceiptTimeouts.CreateProcessingCancellation();
        await using var input = File.OpenRead(Path.Combine(Path.GetDirectoryName(manifest)!, sample.Image));
        var image = await normalizer.NormalizeAsync(input, timeout.Token);
        var actual = ReceiptDraftValidation.Validate(await extractor.ExtractAsync(image, timeout.Token));
        var lines = actual.Lines.Where(l => l.Kind is "Item" or "Discount" or "Deposit").ToArray();
        var matched = sample.Rows?.Zip(lines).Count(pair =>
            pair.First.Kind == pair.Second.Kind && pair.First.Description == pair.Second.Description
            && Amount(pair.First.Amount, out var expectedPrice) && Amount(pair.Second.Amount, out var price) && expectedPrice == price
            && (pair.First.Quantity is null || Amount(pair.First.Quantity, out var q) && Amount(pair.Second.Quantity, out var qty) && q == qty));
        result = result with { RowsMatched = matched, ObservedRows = lines.Length,
            ExpectedRows = sample.Rows?.Length, VerificationIncomplete = actual.Warnings.Contains("verification_incomplete"), TotalCorrect = Amount(actual.Total, out var observed) && Amount(sample.Total, out var expected) && observed == expected,
            DateCorrect = actual.Date == sample.Date, CurrencyCorrect = actual.Currency == sample.Currency, Outcome = "extracted" };
    }
    catch (Exception ex) when (ex is not OutOfMemoryException) { /* Never log provider/image content. A failed sample fails all fields. */ }
    results.Add(result with { Seconds = Stopwatch.GetElapsedTime(start).TotalSeconds, Tokens = tokens - before, EstimatedUsd = estimatedUsd });
    // Checkpoint after every paid call; avoid repeated calls after interruption.
    await File.WriteAllTextAsync(args[2], JsonSerializer.Serialize(new { Provider = provider, Model = model, At = DateTimeOffset.UtcNow, Complete = results.Count == samples.Length, Results = results }, jsonOptions));
}
var passed = results.All(r => r.ExpectedRows is null || r.ExpectedRows == r.RowsMatched && r.ExpectedRows == r.ObservedRows)
    && new[] { "hu", "de", "en" }.All(l => {
    var group = results.Where(r => r.Language == l).ToArray();
    return group.Count(r => r.TotalCorrect) >= Math.Ceiling(group.Length * .95)
        && group.Count(r => r.DateCorrect) >= Math.Ceiling(group.Length * .95) && group.All(r => r.CurrencyCorrect);
});
Console.WriteLine(passed ? "PASS extraction field accuracy gate; manual review and operational rollout checks remain required." : "FAIL extraction field accuracy gate. Inspect the private results.");
return passed ? 0 : 1;

static bool Amount(string? value, out decimal amount) => decimal.TryParse(value, NumberStyles.AllowDecimalPoint | NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out amount);
internal sealed record Sample(string Id, string Language, string Image, string Date, string Currency, string Total, ExpectedRow[]? Rows = null);
internal sealed record ExpectedRow(string Kind, string Description, string Amount, string? Quantity = null);
internal sealed record Result(string Id, string Language, bool TotalCorrect, bool DateCorrect, bool CurrencyCorrect, double Seconds, long Tokens, string Outcome,
    int? ExpectedRows = null, int? ObservedRows = null, int? RowsMatched = null, bool? VerificationIncomplete = null, double? EstimatedUsd = null);
