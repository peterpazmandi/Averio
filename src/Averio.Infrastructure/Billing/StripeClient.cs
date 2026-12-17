using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Averio.Application.Billing;

namespace Averio.Infrastructure.Billing;

public sealed class StripeClient(HttpClient http, StripeOptions options, BillingOptions billing)
{
    public const string ApiVersion = "2025-02-24.acacia";
    public static bool ValidId(string? value, string prefix) => value is not null
        && Regex.IsMatch(value, "\\A" + Regex.Escape(prefix) + "_[A-Za-z0-9_]{1,90}\\z", RegexOptions.CultureInvariant);
    public static bool ValidConfiguration(StripeOptions o, string environment) => !o.Enabled ||
        environment == "sandbox" && (o.ApiKey.StartsWith("sk_test_", StringComparison.Ordinal) || o.ApiKey.StartsWith("rk_test_", StringComparison.Ordinal))
        && o.WebhookSecret.StartsWith("whsec_", StringComparison.Ordinal) && ValidId(o.MonthlyPriceId, "price")
        && ValidId(o.PortalConfigurationId, "bpc") && Uri.TryCreate(o.FrontendBaseUrl, UriKind.Absolute, out var uri)
        && string.IsNullOrEmpty(uri.UserInfo) && string.IsNullOrEmpty(uri.Query) && string.IsNullOrEmpty(uri.Fragment)
        && (uri.Scheme == "https" || uri.Scheme == "http" && uri.IsLoopback);
    public async Task<JsonElement> SendAsync(HttpMethod method, string path, IReadOnlyDictionary<string, string>? form,
        CancellationToken ct, string? key = null)
    {
        if (!options.Enabled || !ValidConfiguration(options, billing.Environment)) throw new InvalidOperationException("Stripe test billing is unavailable.");
        if (!Regex.IsMatch(path, "\\A[a-z_]+(?:/[A-Za-z0-9_]+)*\\z", RegexOptions.CultureInvariant)) throw new ArgumentException("Invalid Stripe path.");
        if (method != HttpMethod.Get && method != HttpMethod.Post && method != HttpMethod.Delete) throw new ArgumentException("Invalid Stripe method.");
        if (method == HttpMethod.Post && (string.IsNullOrWhiteSpace(key) || key.Length > 255 || key.Any(char.IsControl)))
            throw new ArgumentException("Stripe POST requires a durable idempotency key.");
        using var request = new HttpRequestMessage(method, "https://api.stripe.com/v1/" + path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.ApiKey);
        request.Headers.Add("Stripe-Version", ApiVersion);
        if (method == HttpMethod.Post) request.Headers.Add("Idempotency-Key", key!);
        if (form is not null) request.Content = new FormUrlEncodedContent(form);
        using var response = await http.SendAsync(request, ct);
        response.EnsureSuccessStatusCode(); // Never expose provider error bodies or secrets.
        using var doc = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
        var value = doc.RootElement;
        if (value.TryGetProperty("livemode", out var live) && live.GetBoolean()) throw new InvalidOperationException("Live Stripe object rejected.");
        return value.Clone();
    }
    public Task<JsonElement> GetAsync(string type, string id, CancellationToken ct)
    {
        var prefix = type switch { "prices" => "price", "checkout/sessions" => "cs_test", "subscriptions" => "sub",
            "invoices" => "in", "charges" => "ch", "events" => "evt", "disputes" => "dp",
            "billing_portal/configurations" => "bpc", _ => throw new ArgumentException("Unknown Stripe resource.") };
        if (!ValidId(id, prefix)) throw new InvalidOperationException("Invalid Stripe identifier.");
        return SendAsync(HttpMethod.Get, type + "/" + id, null, ct);
    }
    public static void ValidatePrice(JsonElement p, string id, bool requireActive = true)
    {
        if (p.GetProperty("id").GetString() != id || p.GetProperty("object").GetString() != "price"
            || requireActive && !p.GetProperty("active").GetBoolean() || p.GetProperty("livemode").GetBoolean()
            || p.GetProperty("unit_amount").GetInt32() != 990 || p.GetProperty("currency").GetString() != "usd"
            || p.GetProperty("type").GetString() != "recurring" || p.GetProperty("billing_scheme").GetString() != "per_unit"
            || p.GetProperty("tax_behavior").GetString() != "inclusive" || HasValue(p, "custom_unit_amount") || HasValue(p, "transform_quantity")
            || p.GetProperty("recurring").GetProperty("interval").GetString() != "month"
            || p.GetProperty("recurring").GetProperty("interval_count").GetInt32() != 1
            || p.GetProperty("recurring").GetProperty("usage_type").GetString() != "licensed"
            || HasValue(p.GetProperty("recurring"), "trial_period_days")) throw new InvalidOperationException("Unexpected Stripe launch price.");
    }
    private static bool HasValue(JsonElement p, string field) => p.TryGetProperty(field, out var v) && v.ValueKind != JsonValueKind.Null;
}
