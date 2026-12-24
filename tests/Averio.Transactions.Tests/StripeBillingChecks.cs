using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Averio.Api.Security;
using Averio.Application.Billing;
using Averio.Domain.Billing;
using Averio.Infrastructure.Billing;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Http;

internal static class StripeBillingChecks
{
    public static void Run()
    {
        Check(StripeClient.ApiVersion == "2026-12-16.endive", "Explicit tested stable Stripe API pin");
        Check(StripeClient.SupportedEventVersion(StripeClient.ApiVersion)
            && StripeClient.SupportedEventVersion(StripeClient.LegacyEventVersion)
            && !StripeClient.SupportedEventVersion("2026-12-16.preview")
            && !StripeClient.SupportedEventVersion("2024-06-20"), "Only tested webhook delivery versions");
        var now = new DateTimeOffset(2026, 12, 17, 0, 0, 0, TimeSpan.Zero);
        var raw = Encoding.UTF8.GetBytes("{\"id\":\"evt_Fixture\",\"text\":\"árvíz\"}");
        var t = now.ToUnixTimeSeconds();
        const string secret = "whsec_fixture";
        var signature = Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret),
            Encoding.UTF8.GetBytes(t + "." + Encoding.UTF8.GetString(raw))));
        var header = $"t={t},v1={signature}";
        Check(StripeSignature.Verify(raw, header, secret, now), "Valid raw-body Stripe signature");
        Check(StripeSignature.Verify(raw, $"t={t},v1=invalid,v1={signature}", secret, now), "Secret rotation");
        Check(!StripeSignature.Verify(raw, header, "wrong", now), "Wrong endpoint secret");
        Check(!StripeSignature.Verify(Encoding.UTF8.GetBytes("{}"), header, secret, now), "Body tampering");
        Check(!StripeSignature.Verify(raw, header, secret, now.AddSeconds(301)), "Stale signature");
        Check(!StripeSignature.Verify(raw, header, secret, now.AddSeconds(-301)), "Future signature");
        Check(StripeSignature.Verify(raw, header, secret, now.AddSeconds(300)), "Timestamp tolerance boundary");
        Check(!StripeSignature.Verify(raw, header + $",t={t}", secret, now), "Duplicate timestamp");
        Check(!StripeSignature.Verify(raw, $"t={t},v0={signature}", secret, now), "Wrong signing scheme");
        Check(!StripeSignature.Verify(raw, "t=overflow,v1=00", secret, now), "Invalid timestamp");
        Check(!StripeSignature.Verify(raw, "", secret, now), "Missing signature header");
        Check(StripeClient.ValidId("price_Uppercase123", "price") && StripeClient.ValidId("cs_test_AbC123", "cs_test"), "Stripe identifier format");
        Check(!StripeClient.ValidId("price_Fixture\n", "price") && !StripeClient.ValidId("price_Test/../../customers", "price"), "Reject unsafe identifiers");
        var options = new StripeOptions { Enabled = true, ApiKey = "sk_test_fixture", WebhookSecret = secret,
            MonthlyPriceId = "price_Fixture", PortalConfigurationId = "bpc_Fixture", FrontendBaseUrl = "http://localhost:5173" };
        Check(StripeClient.ValidConfiguration(options, "sandbox"), "Test configuration");
        Check(!StripeClient.ValidConfiguration(options, "production"), "Test configuration cannot enable production");
        options.ApiKey = "sk_live_fixture";
        Check(!StripeClient.ValidConfiguration(options, "sandbox"), "Live key cannot charge in sandbox");
        options.FrontendBaseUrl = "https://averioapp.com";
        Check(StripeClient.ValidConfiguration(options, "production"), "Live configuration accepts the production origin");
        Check(!options.AllowsNewCheckouts("production") && options.AllowsNewCheckouts("sandbox"), "Production requires explicit purchase opt-in");
        options.NewCheckoutsEnabled = true;
        Check(options.AllowsNewCheckouts("production"), "Explicit production purchase opt-in");
        options.NewCheckoutsEnabled = false;
        Check(!options.AllowsNewCheckouts("production") && options.Enabled, "Purchase pause keeps lifecycle enabled");
        options.ApiKey = "rk_live_fixture";
        Check(StripeClient.ValidConfiguration(options, "production"), "Restricted live key");
        options.FrontendBaseUrl = "http://localhost:5173";
        Check(!StripeClient.ValidConfiguration(options, "production"), "Live mode cannot use a local origin");
        options.ApiKey = "rk_test_fixture"; options.FrontendBaseUrl = "https://averioapp.com";
        Check(!StripeClient.ValidConfiguration(options, "sandbox"), "Sandbox cannot use the production origin");
        Check(!StripeClient.ValidConfiguration(options, "production"), "Test key rejected in production");
        options.ApiKey = "sk_test_fixture"; options.FrontendBaseUrl = "http://averioapp.com";
        Check(!StripeClient.ValidConfiguration(options, "sandbox"), "Non-local return URL requires HTTPS");
        const string price = """
            {"id":"price_Fixture","object":"price","active":true,"livemode":false,"unit_amount":990,"currency":"usd",
             "type":"recurring","billing_scheme":"per_unit","tax_behavior":"inclusive","custom_unit_amount":null,"transform_quantity":null,
             "recurring":{"interval":"month","interval_count":1,"usage_type":"licensed","trial_period_days":null}}
            """;
        using (var doc = JsonDocument.Parse(price)) StripeClient.ValidatePrice(doc.RootElement, "price_Fixture");
        using (var doc = JsonDocument.Parse(price.Replace("\"livemode\":false", "\"livemode\":true")))
            StripeClient.ValidatePrice(doc.RootElement, "price_Fixture", expectedLive: true);
        using (var doc = JsonDocument.Parse(price))
        {
            var rejected = false;
            try { StripeClient.ValidatePrice(doc.RootElement, "price_Fixture", expectedLive: true); }
            catch (InvalidOperationException) { rejected = true; }
            Check(rejected, "Test price rejected in production");
        }
        foreach (var invalid in new[] { price.Replace("990", "999"), price.Replace("usd", "eur"), price.Replace("month", "year"),
            price.Replace("inclusive", "exclusive"), price.Replace("\"livemode\":false", "\"livemode\":true"),
            price.Replace("\"interval_count\":1", "\"interval_count\":2"), price.Replace("licensed", "metered"),
            price.Replace("\"trial_period_days\":null", "\"trial_period_days\":7"),
            price.Replace("\"custom_unit_amount\":null", "\"custom_unit_amount\":{}") })
        {
            using var doc = JsonDocument.Parse(invalid);
            var rejected = false;
            try { StripeClient.ValidatePrice(doc.RootElement, "price_Fixture"); } catch (InvalidOperationException) { rejected = true; }
            Check(rejected, "Unexpected offer cannot activate billing");
        }
        var attempt = BillingCheckout.Create(Guid.NewGuid(), Guid.NewGuid(), "Home", "sandbox", "price_Fixture", now, "http://localhost:5173");
        Check(attempt.ContractVersion == 3 && attempt.RequestFrontendBaseUrl == "http://localhost:5173", "New checkout retains its original request origin");
        attempt.Review(); attempt.Bind("cs_test_Recovery");
        Check(!attempt.RequiresReview, "A verified recovery event can release manual-review state");
        attempt.Cancel(now); attempt.Defer(now);
        Check(attempt.Open && attempt.CancellationRequested && attempt.NextAttemptAt > now, "Cancellation intent never releases ambiguous checkout reservation");
        attempt.Close("Expired"); Check(!attempt.Open, "Confirmed expiry releases reservation");
        var subscription = HouseholdSubscription.Create(Guid.NewGuid(), Guid.NewGuid(), "Home", "sandbox", "sub_Test", "cus_Test", now);
        subscription.ScheduleSync(now.AddHours(6)); subscription.RequestCancellation(now);
        Check(subscription.Provider == "stripe" && subscription.NextSyncAt == now, "Cancellation schedules immediate reconciliation");
        var anti = new CountingAntiforgery();
        var middleware = new CsrfProtectionMiddleware(_ => Task.CompletedTask);
        foreach (var path in new[] { "/api/v1/billing/stripe/events", "/api/v1/billing/stripe/events/child", "/api/v1/billing/purchases/id/portal-sessions", "/api/v1/households/id/billing/checkouts" })
        {
            var context = new DefaultHttpContext(); context.Request.Method = "POST"; context.Request.Path = path;
            middleware.InvokeAsync(context, anti).GetAwaiter().GetResult();
        }
        Check(anti.Calls == 3, "CSRF exemption applies only to the exact signed webhook POST");
    }
    private static void Check(bool success, string message) { if (!success) throw new Exception(message); }
    private sealed class CountingAntiforgery : IAntiforgery
    {
        public int Calls { get; private set; }
        public Task ValidateRequestAsync(HttpContext context) { Calls++; return Task.CompletedTask; }
        public Task<bool> IsRequestValidAsync(HttpContext context) => Task.FromResult(true);
        public AntiforgeryTokenSet GetAndStoreTokens(HttpContext context) => throw new NotSupportedException();
        public AntiforgeryTokenSet GetTokens(HttpContext context) => throw new NotSupportedException();
        public void SetCookieTokenAndHeader(HttpContext context) => throw new NotSupportedException();
    }
}
