using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Averio.Application.Billing;

namespace Averio.Infrastructure.Billing;

public sealed class StripeClient(HttpClient http, StripeOptions options, BillingOptions billing)
{
    public const string ApiVersion = "2026-12-16.endive";
    public const string LegacyEventVersion = "2025-02-24.acacia";
    public static bool SupportedEventVersion(string version) => version is ApiVersion or LegacyEventVersion;
    public static bool ValidId(string? value, string prefix) => value is not null
        && Regex.IsMatch(value, "\\A" + Regex.Escape(prefix) + "_[A-Za-z0-9_]{1,90}\\z", RegexOptions.CultureInvariant);
    public static bool IsProduction(string environment) => environment == "production";
    public static string CheckoutPrefix(string environment) => environment switch
    {
        "sandbox" => "cs_test",
        "production" => "cs_live",
        _ => throw new ArgumentException("Unknown billing environment.")
    };
    public static bool ModeMatches(JsonElement value, string environment) =>
        (environment is "sandbox" or "production") && value.ValueKind == JsonValueKind.Object
        && value.TryGetProperty("livemode", out var mode)
        && mode.ValueKind == (IsProduction(environment) ? JsonValueKind.True : JsonValueKind.False);

    public static bool ValidConfiguration(StripeOptions o, string environment)
    {
        if (environment is not ("sandbox" or "production")) return false;
        if (!o.Enabled) return true;
        var live = IsProduction(environment);
        var keyMode = live ? "live" : "test";
        if (!(o.ApiKey.StartsWith("sk_" + keyMode + "_", StringComparison.Ordinal)
            || o.ApiKey.StartsWith("rk_" + keyMode + "_", StringComparison.Ordinal))
            || !o.WebhookSecret.StartsWith("whsec_", StringComparison.Ordinal) || !ValidId(o.MonthlyPriceId, "price")
            || !ValidId(o.PortalConfigurationId, "bpc")
            || !Uri.TryCreate(o.FrontendBaseUrl, UriKind.Absolute, out var uri)
            || uri.UserInfo.Length != 0 || uri.Query.Length != 0 || uri.Fragment.Length != 0 || uri.AbsolutePath != "/")
            return false;
        // The production return origin is intentionally fixed; no live billing against a local or integration site.
        var productionOrigin = uri.Scheme == "https" && uri.Host == "averioapp.com" && uri.IsDefaultPort;
        return live ? productionOrigin : !productionOrigin && (uri.Scheme == "https" || uri.Scheme == "http" && uri.IsLoopback);
    }

    private static void VerifyNestedModes(JsonElement value, string environment)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            if (value.TryGetProperty("livemode", out _) && !ModeMatches(value, environment))
                throw new InvalidOperationException("Stripe resource mode mismatch.");
            foreach (var field in value.EnumerateObject()) VerifyNestedModes(field.Value, environment);
        }
        else if (value.ValueKind == JsonValueKind.Array)
            foreach (var item in value.EnumerateArray()) VerifyNestedModes(item, environment);
    }
    public async Task<JsonElement> SendAsync(HttpMethod method, string path, IReadOnlyDictionary<string, string>? form,
        CancellationToken ct, string? key = null, IReadOnlyDictionary<string, string>? query = null)
    {
        if (!options.Enabled || !ValidConfiguration(options, billing.Environment)) throw new InvalidOperationException("Stripe billing is unavailable.");
        if (!Regex.IsMatch(path, "\\A[a-z_]+(?:/[A-Za-z0-9_]+)*\\z", RegexOptions.CultureInvariant)) throw new ArgumentException("Invalid Stripe path.");
        if (method != HttpMethod.Get && method != HttpMethod.Post && method != HttpMethod.Delete) throw new ArgumentException("Invalid Stripe method.");
        if (method == HttpMethod.Post && (string.IsNullOrWhiteSpace(key) || key.Length > 255 || key.Any(char.IsControl)))
            throw new ArgumentException("Stripe POST requires a durable idempotency key.");
        if (query is not null && method != HttpMethod.Get) throw new ArgumentException("Query parameters require GET.");
        var suffix = query is null ? "" : "?" + string.Join("&", query.Select(x => Uri.EscapeDataString(x.Key) + "=" + Uri.EscapeDataString(x.Value)));
        using var request = new HttpRequestMessage(method, "https://api.stripe.com/v1/" + path + suffix);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.ApiKey);
        request.Headers.Add("Stripe-Version", ApiVersion);
        if (method == HttpMethod.Post) request.Headers.Add("Idempotency-Key", key!);
        if (form is not null) request.Content = new FormUrlEncodedContent(form);
        using var response = await http.SendAsync(request, ct);
        response.EnsureSuccessStatusCode(); // Never expose provider error bodies or secrets.
        using var doc = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
        var value = doc.RootElement;
        // The only list endpoint here has no envelope livemode; each InvoicePayment must carry it.
        if (path == "invoice_payments")
        {
            foreach (var payment in value.GetProperty("data").EnumerateArray())
                if (!ModeMatches(payment, billing.Environment)) throw new InvalidOperationException("Stripe invoice payment mode mismatch.");
        }
        else if (!ModeMatches(value, billing.Environment)) throw new InvalidOperationException("Stripe resource mode mismatch.");
        // Historical Event snapshots are not used as financial evidence; check the envelope and
        // refetch all financial resources using the pinned version. Other nested objects must agree.
        if (!path.StartsWith("events/", StringComparison.Ordinal)) VerifyNestedModes(value, billing.Environment);
        return value.Clone();
    }
    public async Task<JsonElement> GetAsync(string type, string id, CancellationToken ct)
    {
        var prefix = type switch { "prices" => "price", "checkout/sessions" => CheckoutPrefix(billing.Environment), "subscriptions" => "sub",
            "invoices" => "in", "charges" => "ch", "events" => "evt", "disputes" => "dp",
            "payment_intents" => "pi", "billing_portal/configurations" => "bpc", _ => throw new ArgumentException("Unknown Stripe resource.") };
        if (!ValidId(id, prefix)) throw new InvalidOperationException("Invalid Stripe identifier.");
        var value = await SendAsync(HttpMethod.Get, type + "/" + id, null, ct);
        if (value.GetProperty("id").GetString() != id) throw new InvalidOperationException("Stripe resource identity mismatch.");
        return value;
    }
    public Task<JsonElement> InvoicePaymentsAsync(string? invoice, string? paymentIntent, string? after, CancellationToken ct)
    {
        if ((invoice is null) == (paymentIntent is null) || invoice is not null && !ValidId(invoice, "in")
            || paymentIntent is not null && !ValidId(paymentIntent, "pi") || after is not null && !ValidId(after, "inpay"))
            throw new ArgumentException("Invalid invoice payment filter.");
        var query = new Dictionary<string, string> { ["status"] = "paid", ["limit"] = "100" };
        if (invoice is not null) query["invoice"] = invoice;
        else { query["payment[type]"] = "payment_intent"; query["payment[payment_intent]"] = paymentIntent!; }
        if (after is not null) query["starting_after"] = after;
        return SendAsync(HttpMethod.Get, "invoice_payments", null, ct, query: query);
    }
    public static void ValidatePrice(JsonElement p, string id, bool requireActive = true, bool expectedLive = false)
    {
        if (p.GetProperty("id").GetString() != id || p.GetProperty("object").GetString() != "price"
            || requireActive && !p.GetProperty("active").GetBoolean() || !ModeMatches(p, expectedLive ? "production" : "sandbox")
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
