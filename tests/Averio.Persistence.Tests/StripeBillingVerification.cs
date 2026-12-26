using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Averio.Application.Billing;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Application.Entitlements;
using Averio.Application.Notifications;
using Averio.Domain.Billing;
using Averio.Infrastructure.Billing;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

internal static class StripeBillingVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture f, MutableTimeProvider clock)
    {
        foreach (var live in new[] { false, true })
        {
            await RunCaseAsync(provider, user, f, clock, dispute: false, live: live);
            await RunCaseAsync(provider, user, f, clock, dispute: true, live: live);
        }
    }
    private static async Task RunCaseAsync(IServiceProvider provider, MutableCurrentUser user, Fixture f, MutableTimeProvider clock, bool dispute, bool live)
    {
        var now = clock.GetUtcNow();
        var environment = live ? "production" : "sandbox";
        var billing = new BillingOptions { Environment = environment };
        var sessionId = live ? "cs_live_Fixture" : "cs_test_Fixture";
        using var remote = new FakeStripe(now, live);
        using var http = new HttpClient(remote);
        var options = new StripeOptions { Enabled = true, NewCheckoutsEnabled = true, ApiKey = live ? "rk_live_fixture" : "sk_test_fixture", WebhookSecret = "whsec_fixture",
            MonthlyPriceId = "price_Fixture", PortalConfigurationId = "bpc_Fixture", FrontendBaseUrl = live ? "https://averioapp.com" : "http://localhost:5173" };
        var client = new StripeClient(http, options, billing);
        async Task<T> Run<T>(Func<StripeBilling, AverioDbContext, Task<T>> action)
        {
            using var scope = provider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var service = new StripeBilling(db, scope.ServiceProvider.GetRequiredService<IHouseholdRepository>(), client, options,
                billing, clock, NullLogger<StripeBilling>.Instance, scope.ServiceProvider.GetRequiredService<INotificationChangePublisher>());
            return await action(service, db);
        }
        Task Pass() => Run(async (s, _) => { await s.ProcessAsync(default); return true; });
        async Task Event(string id, string type, string objectId, string? originalVersion = null, string? deliveryVersion = null)
        {
            remote.Events[id] = JsonSerializer.SerializeToNode(new { id, type, api_version = originalVersion ?? StripeClient.ApiVersion,
                livemode = live, data = new { @object = new { id = objectId } } })!;
            var deliveredEvent = remote.Events[id].DeepClone();
            deliveredEvent["api_version"] = deliveryVersion ?? StripeClient.ApiVersion;
            async Task<bool> Deliver(JsonNode evt)
            {
            var body = Encoding.UTF8.GetBytes(evt.ToJsonString());
            var prefix = clock.GetUtcNow().ToUnixTimeSeconds() + ".";
            var signed = Encoding.UTF8.GetBytes(prefix + Encoding.UTF8.GetString(body));
            var signature = Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(options.WebhookSecret), signed));
            var header = $"t={clock.GetUtcNow().ToUnixTimeSeconds()},v1={signature}";
            return await Run((s, _) => s.ReceiveAsync(body, header, default));
            }
            var wrongMode = deliveredEvent.DeepClone();
            wrongMode["livemode"] = !live;
            Check(!await Deliver(wrongMode), "Signed wrong-mode event rejected");
            Check(await Deliver(deliveredEvent), "Signed matching-mode event accepted");
            await Deliver(deliveredEvent);
            Check(await Run((_, db) => db.Set<BillingWebhook>().CountAsync(x => x.Environment == environment && x.EventId == id)) == 1, "Webhook deduplication");
            await Pass();
            var delivered = await Run((_, db) => db.Set<BillingWebhook>().AsNoTracking().SingleAsync(x => x.Environment == environment && x.EventId == id));
            Check(delivered.ProcessedAt.HasValue, $"Event {id} should process (attempts={delivered.Attempts})");
        }
        async Task<HouseholdSubscription> Purchase() => await Run((_, db) => db.Set<HouseholdSubscription>().AsNoTracking()
            .SingleAsync(x => x.HouseholdId == f.HouseholdId && x.Environment == environment && x.IsCurrent));
        try
        {
            user.UserId = f.OwnerUserId;
            await Reject<ForbiddenException>(() => Run((s, _) => s.CreateAsync(f.HouseholdId, f.MemberUserId, default)));
            await Reject<NotFoundException>(() => Run((s, _) => s.CreateAsync(f.HouseholdId, Guid.NewGuid(), default)));
            await Run(async (_, db) =>
            {
                var manager = HouseholdBillingManager.Create(f.HouseholdId, now);
                manager.Nominate(f.OwnerUserId, now); manager.Accept(f.OwnerUserId, now);
                db.Add(manager); await db.SaveChangesAsync(); return true;
            });
            // Existing rows retain contract 1. Never retry an unknown old creation with changed parameters.
            var legacy = await Run(async (_, db) =>
            {
                var a = BillingCheckout.Create(f.HouseholdId, f.OwnerUserId, "Legacy", environment, "price_Fixture", now);
                db.Add(a); db.Entry(a).Property(x => x.ContractVersion).CurrentValue = 1;
                await db.SaveChangesAsync(); return a.Id;
            });
            await Pass();
            var held = await Run((_, db) => db.Set<BillingCheckout>().AsNoTracking().SingleAsync(x => x.Id == legacy));
            Check(held.RequiresReview && held.Open && remote.NewSessions == 0, "Legacy ambiguous checkout stays reserved without a changed-parameter retry");
            // Fixture-only removal: no provider request was made for this synthetic row.
            await Run(async (_, db) => { await db.Set<BillingCheckout>().Where(x => x.Id == legacy).ExecuteDeleteAsync(); return true; });
            remote.LoseCreationResponse = true;
            var first = await Run((s, _) => s.CreateAsync(f.HouseholdId, f.OwnerUserId, default));
            Check(first.Status == "Pending" && first.CheckoutUrl is null, "Lost creation response grants no URL or access");
            var pending = await Run((s, _) => s.GetAsync(first.Id, f.OwnerUserId, default));
            Check(pending.CheckoutUrl is null && remote.NewSessions == 1, "GET does not create another hosted purchase");
            await Reject<NotFoundException>(() => Run((s, _) => s.GetAsync(first.Id, f.MemberUserId, default)));
            options.NewCheckoutsEnabled = false;
            await Reject<ConflictException>(() => Run((s, _) => s.CreateAsync(f.HouseholdId, f.OwnerUserId, default)));
            await Pass();
            Check(remote.NewSessions == 1, "Paused purchases do not create another checkout");
            options.NewCheckoutsEnabled = true;
            var originalOrigin = options.FrontendBaseUrl;
            if (!live) options.FrontendBaseUrl = "http://localhost:5174";
            var attempts = await Task.WhenAll(Run((s, _) => s.CreateAsync(f.HouseholdId, f.OwnerUserId, default)),
                Run((s, _) => s.CreateAsync(f.HouseholdId, f.OwnerUserId, default)));
            Check(attempts.All(x => x.Id == first.Id && x.Status == "Open") && remote.NewSessions == 1, "Concurrent checkout retries reuse one provider session");
            Check(remote.CheckoutForm!["success_url"].StartsWith(originalOrigin + "/", StringComparison.Ordinal), "Retry preserves original return origin");
            options.FrontendBaseUrl = originalOrigin;
            Check(remote.CheckoutForm!["line_items[0][price]"] == "price_Fixture" && remote.CheckoutForm["line_items[0][quantity]"] == "1"
                && remote.CheckoutForm["adaptive_pricing[enabled]"] == "false"
                && !remote.CheckoutForm.Keys.Any(x => x.StartsWith("payment_method_types", StringComparison.Ordinal))
                && remote.CheckoutForm["integration_identifier"].StartsWith("averio_household_premium_", StringComparison.Ordinal)
                && !remote.CheckoutForm.ContainsKey("allow_promotion_codes") && !remote.CheckoutForm.ContainsKey("subscription_data[trial_period_days]"), "Fixed offer without trials or promotions");
            Check(await Run((_, db) => db.Set<HouseholdSubscription>().CountAsync(x => x.HouseholdId == f.HouseholdId)) == 0, "An open checkout grants no subscription");
            await Run(async (_, db) =>
            {
                await db.Set<BillingCheckout>().Where(x => x.Id == first.Id).ExecuteUpdateAsync(s => s.SetProperty(x => x.ContractVersion, 1));
                return true;
            });
            clock.Advance(TimeSpan.FromMinutes(2)); await Pass();
            Check((await Run((s, _) => s.GetAsync(first.Id, f.OwnerUserId, default))).Status == "Open" && remote.NewSessions == 1,
                "A known legacy session remains recoverable through the pinned current API");
            remote.Complete = true;
            foreach (var invalid in new[] { "payment_record", "wrong_customer", "partial_capture", "wrong_allocation", "wrong_mode" })
            {
                remote.InvalidPayment = invalid;
                // Verification failures retain exponential retry backoff; advance beyond its one-hour cap.
                clock.Advance(TimeSpan.FromHours(1)); await Pass();
                Check(await Run((_, db) => db.Set<HouseholdSubscription>().CountAsync(x => x.HouseholdId == f.HouseholdId)) == 0,
                    $"Unverified Endive payment ({invalid}) cannot create paid access");
            }
            remote.InvalidPayment = null;
            clock.Advance(TimeSpan.FromHours(1)); await Pass();
            var paid = await Purchase();
            Check(paid.Status == SubscriptionStatus.Active && paid.Provider == "stripe" && paid.PaidThrough == now.AddMonths(1), "Verified invoice activates Premium");
            var notices = await Run((_, db) => db.UserNotifications.CountAsync(x => x.Type == "PremiumActivated" && x.TargetId == paid.Id));
            Check(notices == 2, "Activation notice reaches active household members exactly once");
            await Event("evt_Paid", "invoice.paid", "in_Initial");
            await Event("evt_OldSnapshot", "invoice.paid", "in_Initial", originalVersion: "2024-06-20");
            await Event("evt_AcaciaDelivery", "invoice.paid", "in_Initial", originalVersion: StripeClient.LegacyEventVersion, deliveryVersion: StripeClient.LegacyEventVersion);
            Check((await Purchase()).CancellationRequestedAt is null, "Payment replay must not cancel active purchase");
            remote.Scheduled = true;
            await Event("evt_PortalCancel", "customer.subscription.updated", "sub_Fixture");
            Check((await Purchase()).CancellationMayBeResumed && (await Purchase()).CancellationConfirmedAt.HasValue,
                "A provider-observed voluntary cancellation may be renewed by the active original payer");
            remote.Scheduled = false;
            await Event("evt_PortalRenew", "customer.subscription.updated", "sub_Fixture");
            Check((await Purchase()).CancellationRequestedAt is null && (await Purchase()).Status == SubscriptionStatus.Active
                && !remote.Scheduled && (await Purchase()).PaidThrough == now.AddMonths(1),
                "Verified portal renewal clears voluntary intent without extending paid access or recanceling");
            Check(await Run((_, db) => db.UserNotifications.CountAsync(x => x.Type == "PremiumActivated" && x.TargetId == paid.Id)) == notices, "Payment replay cannot duplicate activation");
            await Reject<ConflictException>(() => Run((s, _) => s.CreateAsync(f.HouseholdId, f.OwnerUserId, default)));
            options.NewCheckoutsEnabled = false;
            await Reject<NotFoundException>(() => Run((s, _) => s.PortalAsync(paid.Id, f.MemberUserId, default)));
            await Run(async (_, db) => { await db.HouseholdMembers.Where(x => x.Id == f.OwnerMemberId).ExecuteUpdateAsync(s => s.SetProperty(x => x.LeftAtUtc, (DateTimeOffset?)clock.GetUtcNow())); return true; });
            var portal = await Run((s, _) => s.PortalAsync(paid.Id, f.OwnerUserId, default));
            Check(portal.Url.StartsWith("https://billing.stripe.com/", StringComparison.Ordinal), "Former payer retains self-only portal access");
            await Run(async (_, db) => { await db.HouseholdMembers.IgnoreQueryFilters().Where(x => x.Id == f.OwnerMemberId).ExecuteUpdateAsync(s => s.SetProperty(x => x.LeftAtUtc, (DateTimeOffset?)null)); return true; });
            Check((await Purchase()).CancellationRequestedAt is null, "Portal access must not cancel active purchase");
            remote.Renewal = true;
            await Event("evt_Failed", "invoice.payment_failed", "in_Renewal");
            var failed = await Purchase();
            Check(failed.AccessUntil() == now.AddMonths(1).AddDays(7), "Failed renewal has one boundary-anchored grace period");
            clock.Advance(TimeSpan.FromDays(1));
            await Event("evt_FailedAgain", "invoice.payment_failed", "in_Renewal");
            Check((await Purchase()).AccessUntil() == now.AddMonths(1).AddDays(7), "Retry cannot extend grace");
            remote.RenewalPaid = true;
            await Event("evt_AsyncPayment", "checkout.session.async_payment_succeeded", sessionId);
            Check((await Purchase()).Status == SubscriptionStatus.Active && (await Purchase()).PaidThrough == now.AddMonths(2),
                "An async payment event reconciles a known subscription even after its checkout is closed");
            await Event("evt_Renewed", "invoice.paid", "in_Renewal");
            Check((await Purchase()).Status == SubscriptionStatus.Active && (await Purchase()).PaidThrough == now.AddMonths(2), "Successful renewal recovers access");
            await Event("evt_StaleFailure", "invoice.payment_failed", "in_Initial");
            Check((await Purchase()).Status == SubscriptionStatus.Active, "Out-of-order stale failure cannot replace current provider facts");
            remote.PartialRefund = true;
            await Event("evt_PartialRefund", "charge.refunded", "ch_Renewal");
            Check((await Purchase()).Status == SubscriptionStatus.Active, "Partial refund retains subscription access");
            remote.PartialRefund = false;
            await Run(async (s, _) => { await s.CancelAsync(first.Id, f.OwnerUserId, default); return true; });
            remote.FailCancellation = true; await Pass();
            Check((await Purchase()).CancellationRequestedAt.HasValue && (await Purchase()).CancellationConfirmedAt is null, "Cancellation outage preserves intent without false confirmation");
            remote.FailCancellation = false; clock.Advance(TimeSpan.FromMinutes(6)); await Pass();
            Check((await Purchase()).CancellationConfirmedAt.HasValue && (await Purchase()).PaidThrough == now.AddMonths(2), "Verified cancellation preserves paid-through access");
            remote.Scheduled = false;
            await Event("evt_ForcedRenew", "customer.subscription.updated", "sub_Fixture");
            Check((await Purchase()).CancellationRequestedAt.HasValue && !(await Purchase()).CancellationMayBeResumed && remote.Scheduled,
                "Portal renewal cannot bypass a required checkout/household cancellation");
            remote.Refunded = !dispute; remote.Disputed = dispute; remote.FailCancellation = true;
            remote.PaginateRisk = true;
            await Event("evt_Risk", dispute ? "charge.dispute.created" : "charge.refunded", dispute ? "dp_Fixture" : "ch_Renewal");
            Check((await Purchase()).Status == SubscriptionStatus.Revoked && (await Purchase()).AccessUntil() is null, "Refund revokes access even when cancellation is unavailable");
            Check(remote.RiskPages >= 2, "Risk linkage follows all InvoicePayment pages, including unrelated invoices");
            await Reject<ConflictException>(() => Run((s, _) => s.CreateAsync(f.HouseholdId, f.OwnerUserId, default)));
            remote.FailCancellation = false; clock.Advance(TimeSpan.FromMinutes(6)); await Pass();
            Check(remote.Canceled, "Revocation eventually stops provider renewals");
            Console.WriteLine("PASS Stripe checkout recovery/concurrency, verified payment, renewal grace/recovery, event ordering, cancellation retries, refund outage and payer portal privacy");
        }
        finally
        {
            clock.Advance(now - clock.GetUtcNow());
            user.UserId = f.OwnerUserId;
            await Run(async (_, db) =>
            {
                await db.HouseholdMembers.IgnoreQueryFilters().Where(x => x.Id == f.OwnerMemberId).ExecuteUpdateAsync(s => s.SetProperty(x => x.LeftAtUtc, (DateTimeOffset?)null));
                var noticeIds = db.UserNotifications.Where(x => x.Type == "PremiumActivated" && x.HouseholdId == f.HouseholdId).Select(x => x.Id);
                await db.NotificationPushOutboxRows.Where(x => noticeIds.Contains(x.NotificationId)).ExecuteDeleteAsync();
                await db.UserNotifications.Where(x => x.Type == "PremiumActivated" && x.HouseholdId == f.HouseholdId).ExecuteDeleteAsync();
                await db.Set<BillingWebhook>().ExecuteDeleteAsync();
                await db.Set<BillingCheckout>().Where(x => x.HouseholdId == f.HouseholdId).ExecuteDeleteAsync();
                await db.Set<HouseholdSubscription>().Where(x => x.HouseholdId == f.HouseholdId).ExecuteDeleteAsync();
                await db.Set<HouseholdBillingManager>().Where(x => x.HouseholdId == f.HouseholdId).ExecuteDeleteAsync();
                return true;
            });
        }
    }
    private static void Check(bool success, string message) { if (!success) throw new Exception(message); }
    private static async Task Reject<T>(Func<Task> action) where T : Exception
    { try { await action(); } catch (T) { return; } throw new Exception($"Expected {typeof(T).Name}"); }

    private sealed class FakeStripe(DateTimeOffset created, bool live) : HttpMessageHandler
    {
        public Dictionary<string, JsonNode> Events { get; } = [];
        public Dictionary<string, string>? CheckoutForm { get; private set; }
        public int NewSessions { get; private set; }
        public bool LoseCreationResponse { get; set; }
        public bool Complete { get; set; }
        public bool Renewal { get; set; }
        public bool RenewalPaid { get; set; }
        public bool Refunded { get; set; }
        public bool Disputed { get; set; }
        public string? InvalidPayment { get; set; }
        public bool PaginateRisk { get; set; }
        public int RiskPages { get; private set; }
        public bool PartialRefund { get; set; }
        public bool FailCancellation { get; set; }
        public bool Canceled { get; private set; }
        public bool Scheduled { get; set; }
        private string checkoutId = "";
        private string SessionId => live ? "cs_live_Fixture" : "cs_test_Fixture";
        private JsonNode Price => JsonNode.Parse("""
            {"id":"price_Fixture","object":"price","livemode":false,"active":true,"unit_amount":990,"currency":"usd",
             "type":"recurring","billing_scheme":"per_unit","tax_behavior":"inclusive","custom_unit_amount":null,"transform_quantity":null,
             "recurring":{"interval":"month","interval_count":1,"usage_type":"licensed","trial_period_days":null}}
            """.Replace("\"livemode\":false", live ? "\"livemode\":true" : "\"livemode\":false"))!;
        private JsonNode Session => JsonSerializer.SerializeToNode(new { id = SessionId, livemode = live, mode = "subscription",
            status = Complete ? "complete" : "open", client_reference_id = checkoutId, metadata = new { averio_checkout_id = checkoutId },
            customer = "cus_Fixture", subscription = Complete ? "sub_Fixture" : null, url = "https://checkout.stripe.com/c/pay/fixture" })!;
        private JsonNode Subscription => new JsonObject { ["id"] = "sub_Fixture", ["livemode"] = live, ["customer"] = "cus_Fixture", ["currency"] = "usd",
            ["metadata"] = new JsonObject { ["averio_checkout_id"] = checkoutId }, ["trial_start"] = null,
            ["status"] = Canceled ? "canceled" : Renewal && !RenewalPaid ? "past_due" : "active", ["cancel_at_period_end"] = Scheduled,
            ["latest_invoice"] = Renewal ? "in_Renewal" : "in_Initial",
            ["items"] = new JsonObject { ["has_more"] = false, ["data"] = new JsonArray(new JsonObject { ["id"] = "si_Fixture", ["quantity"] = 1, ["price"] = Price,
                ["current_period_end"] = created.AddMonths(Renewal ? 2 : 1).ToUnixTimeSeconds() }) } };
        private JsonNode Invoice(string id)
        {
            var renewal = id == "in_Renewal"; var paid = !renewal || RenewalPaid;
            var start = created.AddMonths(renewal ? 1 : 0); var end = created.AddMonths(renewal ? 2 : 1);
            return new JsonObject { ["id"] = id, ["livemode"] = live, ["customer"] = "cus_Fixture",
                ["parent"] = id == "in_Unrelated" ? null : new JsonObject { ["type"] = "subscription_details", ["subscription_details"] = new JsonObject { ["subscription"] = "sub_Fixture" } },
                ["currency"] = "usd", ["total"] = 990, ["amount_paid"] = paid ? 990 : 0, ["amount_due"] = 990, ["amount_remaining"] = paid ? 0 : 990,
                ["status"] = paid ? "paid" : "open", ["attempted"] = true,
                ["collection_method"] = "charge_automatically", ["billing_reason"] = renewal ? "subscription_cycle" : "subscription_create",
                ["lines"] = new JsonObject { ["has_more"] = false,
                    ["data"] = new JsonArray(new JsonObject { ["quantity"] = 1, ["amount"] = 990,
                        ["parent"] = new JsonObject { ["type"] = "subscription_item_details", ["subscription_item_details"] = new JsonObject { ["proration"] = false, ["subscription_item"] = "si_Fixture", ["subscription"] = "sub_Fixture" } },
                        ["pricing"] = new JsonObject { ["type"] = "price_details", ["price_details"] = new JsonObject { ["price"] = "price_Fixture", ["product"] = "prod_Fixture" } },
                        ["period"] = new JsonObject { ["start"] = start.ToUnixTimeSeconds(), ["end"] = end.ToUnixTimeSeconds() } }) } };
        }
        private JsonNode Payment(string invoice, string intent, string id) => new JsonObject {
            ["id"] = id, ["object"] = "invoice_payment", ["livemode"] = InvalidPayment == "wrong_mode" ? !live : live, ["status"] = "paid", ["invoice"] = invoice,
            ["currency"] = "usd", ["amount_paid"] = InvalidPayment == "wrong_allocation" ? 100 : 990, ["amount_requested"] = 990,
            ["payment"] = InvalidPayment == "payment_record" ? new JsonObject { ["type"] = "payment_record", ["payment_record"] = "pr_Fixture" }
                : new JsonObject { ["type"] = "payment_intent", ["payment_intent"] = intent } };
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Check(request.RequestUri!.Host == "api.stripe.com" && request.Headers.GetValues("Stripe-Version").Single() == StripeClient.ApiVersion, "Pinned Stripe API request");
            var path = request.RequestUri.AbsolutePath[4..];
            JsonNode result;
            if (request.Method == HttpMethod.Post && path == "checkout/sessions")
            {
                Check(request.Headers.Contains("Idempotency-Key"), "Checkout idempotency key");
                var text = await request.Content!.ReadAsStringAsync(ct);
                var form = text.Split('&').Select(x => x.Split('=', 2)).ToDictionary(x => WebUtility.UrlDecode(x[0]), x => WebUtility.UrlDecode(x[1]));
                if (CheckoutForm is null) { CheckoutForm = form; checkoutId = form["client_reference_id"]; NewSessions++; }
                Check(checkoutId == form["client_reference_id"] && CheckoutForm!.Count == form.Count && CheckoutForm.All(kv => form.TryGetValue(kv.Key, out var value) && value == kv.Value), "Idempotent checkout parameters");
                if (LoseCreationResponse) { LoseCreationResponse = false; throw new HttpRequestException("synthetic ambiguous outcome"); }
                result = Session;
            }
            else if (path == "checkout/sessions/" + SessionId) result = Session;
            else if (path == "subscriptions/sub_Fixture")
            {
                if (request.Method != HttpMethod.Get)
                {
                    if (FailCancellation) throw new HttpRequestException("synthetic cancellation outage");
                    if (request.Method == HttpMethod.Delete) Canceled = true; else Scheduled = true;
                }
                result = Subscription;
            }
            else if (path.StartsWith("events/", StringComparison.Ordinal)) result = Events[path[7..]];
            else if (path.StartsWith("invoices/", StringComparison.Ordinal)) result = Invoice(path[9..]);
            else if (path == "invoice_payments")
            {
                var query = request.RequestUri.Query.TrimStart('?').Split('&').Select(x => x.Split('=', 2)).ToDictionary(x => Uri.UnescapeDataString(x[0]), x => Uri.UnescapeDataString(x[1]));
                Check(query["status"] == "paid" && query["limit"] == "100", "InvoicePayment listing is filtered and bounded");
                if (query.TryGetValue("invoice", out var invoice)) result = new JsonObject { ["data"] = new JsonArray(Payment(invoice, invoice == "in_Renewal" ? "pi_Renewal" : "pi_Initial", "inpay_Known")), ["has_more"] = false };
                else
                {
                    RiskPages++;
                    var intent = query["payment[payment_intent]"];
                    Check(query["payment[type]"] == "payment_intent", "Risk mapping uses the typed payment relationship");
                    var first = PaginateRisk && !query.ContainsKey("starting_after");
                    result = new JsonObject { ["data"] = new JsonArray(Payment(first ? "in_Unrelated" : intent == "pi_Renewal" ? "in_Renewal" : "in_Initial", intent, first ? "inpay_Unrelated" : "inpay_Known")), ["has_more"] = first };
                }
            }
            else if (path.StartsWith("payment_intents/", StringComparison.Ordinal)) result = JsonSerializer.SerializeToNode(new {
                id = path[16..], livemode = live, status = "succeeded", amount = 990, amount_received = 990, currency = "usd",
                customer = InvalidPayment == "wrong_customer" ? "cus_Other" : "cus_Fixture", latest_charge = path[16..] == "pi_Renewal" ? "ch_Renewal" : "ch_Initial" })!;
            else if (path.StartsWith("charges/", StringComparison.Ordinal)) result = JsonSerializer.SerializeToNode(new {
                id = path[8..], livemode = live, paid = true, captured = true, amount = 990, amount_captured = InvalidPayment == "partial_capture" ? 100 : 990,
                currency = "usd", disputed = Disputed, refunded = Refunded, amount_refunded = Refunded ? 990 : PartialRefund ? 100 : 0,
                customer = "cus_Fixture", payment_intent = path[8..] == "ch_Renewal" ? "pi_Renewal" : "pi_Initial" })!;
            else if (path == "disputes/dp_Fixture") result = JsonSerializer.SerializeToNode(new { id = "dp_Fixture", livemode = live, status = "needs_response", charge = "ch_Renewal", payment_intent = "pi_Renewal" })!;
            else if (path == "prices/price_Fixture") result = Price;
            else if (path == "billing_portal/configurations/bpc_Fixture") result = JsonSerializer.SerializeToNode(new {
                id = "bpc_Fixture", livemode = live, active = true,
                features = new { subscription_update = new { enabled = false }, subscription_cancel = new { enabled = true, mode = "at_period_end" } } })!;
            else if (path == "billing_portal/sessions") result = JsonSerializer.SerializeToNode(new {
                id = "bps_Fixture", livemode = live, customer = "cus_Fixture", configuration = "bpc_Fixture", url = "https://billing.stripe.com/p/session/fixture" })!;
            else throw new Exception("Unexpected Stripe fixture request: " + path);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(result.ToJsonString()) };
        }
    }
}
