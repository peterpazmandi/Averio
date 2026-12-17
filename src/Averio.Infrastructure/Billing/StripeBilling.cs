using System.Text.Json;
using Averio.Application.Billing;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Domain.Billing;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Averio.Infrastructure.Billing;

// All projection changes serialize with household departure and billing-manager consent.
public sealed class StripeBilling(AverioDbContext db, IHouseholdRepository households, StripeClient client,
    StripeOptions options, BillingOptions billing, TimeProvider clock, ILogger<StripeBilling> logger, Averio.Application.Notifications.INotificationChangePublisher changes) : IStripeBilling
{
    private static readonly HashSet<string> EventTypes = ["checkout.session.completed", "checkout.session.expired",
        "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "invoice.paid", "invoice.payment_failed",
        "customer.subscription.updated", "customer.subscription.deleted", "charge.refunded", "charge.dispute.created"];
    private readonly HashSet<Guid> changedUsers = [];
    private DateTimeOffset Now => clock.GetUtcNow();
    private void Enabled()
    {
        if (!options.Enabled) throw new ConflictException("billing_unavailable", "Error_BillingUnavailable");
    }
    public async Task<BillingCheckoutView> CreateAsync(Guid household, Guid payer, CancellationToken ct)
    {
        Enabled();
        Guid id;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            var h = await households.GetByIdForUserAsync(household, payer, ct) ?? throw new NotFoundException("household", household);
            if (!h.IsFinancialSetupCompleted) throw new OnboardingRequiredException();
            if (!await db.Set<HouseholdBillingManager>().AsNoTracking().AnyAsync(x => x.HouseholdId == household && x.ManagerUserId == payer, ct))
                throw new ForbiddenException();
            var current = await db.Set<HouseholdSubscription>().SingleOrDefaultAsync(x => x.HouseholdId == household && x.Environment == billing.Environment && x.IsCurrent, ct);
            if (current is not null)
            {
                if (current.CancellationConfirmedAt is null || current.AccessUntil() > Now) throw Changed();
                if (current.Provider != "stripe") throw Changed();
                var previous = await client.GetAsync("subscriptions", current.ProviderSubscriptionId, ct);
                if (S(previous, "status") is not ("canceled" or "incomplete_expired")) throw Changed();
                current.Retire(Now);
                await db.SaveChangesAsync(ct); // release the filtered current-record index before replacement
            }
            var attempt = await db.Set<BillingCheckout>().SingleOrDefaultAsync(x => x.HouseholdId == household && x.Environment == billing.Environment && x.Open, ct);
            if (attempt is not null && attempt.PayerUserId != payer) throw Changed();
            if (attempt is null)
            {
                attempt = BillingCheckout.Create(household, payer, h.Name ?? "Averio", billing.Environment, options.MonthlyPriceId, Now);
                db.Add(attempt);
                await db.SaveChangesAsync(ct); // durable reservation exists BEFORE contacting Stripe
                BillingMetrics.Record("checkout_reserved", billing.Environment);
            }
            id = attempt.Id;
            await tx.CommitAsync(ct);
        }
        db.ChangeTracker.Clear();
        return await TryCheckoutAsync(id, ct) ?? new(id, "Pending", null, household);
    }
    public async Task<BillingCheckoutView> GetAsync(Guid id, Guid payer, CancellationToken ct)
    {
        Enabled();
        var attempt = await OwnCheckoutAsync(id, payer, ct);
        if (!attempt.Open || attempt.RequiresReview) return new(id, attempt.Status, null, attempt.HouseholdId);
        if (attempt.SessionId is null) return new(id, "Pending", null, attempt.HouseholdId);
        var session = await client.GetAsync("checkout/sessions", attempt.SessionId, ct);
        VerifySession(session, attempt);
        var url = S(session, "status") == "open" && !attempt.CancellationRequested && await ConsentAsync(attempt, ct)
            ? HostedUrl(S(session, "url"), "checkout.stripe.com") : null;
        return new(id, url is null ? "Pending" : "Open", url, attempt.HouseholdId);
    }
    public async Task CancelAsync(Guid id, Guid payer, CancellationToken ct)
    {
        Enabled();
        var own = await OwnCheckoutAsync(id, payer, ct);
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await LockAsync(own.HouseholdId, ct);
            await db.Entry(own).ReloadAsync(ct);
            own.Cancel(Now);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        db.ChangeTracker.Clear();
        await TryCheckoutAsync(id, ct);
    }
    // Keep self-only purchase/checkout administration usable after household departure.
    private async Task<BillingCheckout> OwnCheckoutAsync(Guid id, Guid payer, CancellationToken ct)
        => await db.Set<BillingCheckout>().SingleOrDefaultAsync(x => x.Id == id && x.PayerUserId == payer && x.Environment == billing.Environment, ct)
            ?? throw new NotFoundException("checkout", id);

    public async Task<BillingPortalView> PortalAsync(Guid purchase, Guid payer, CancellationToken ct)
    {
        Enabled();
        var row = await db.Set<HouseholdSubscription>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == purchase
            && x.PayerUserId == payer && x.Environment == billing.Environment && x.Provider == "stripe", ct)
            ?? throw new NotFoundException("purchase", purchase);
        var config = await client.GetAsync("billing_portal/configurations", options.PortalConfigurationId, ct);
        var features = config.GetProperty("features");
        if (!config.GetProperty("active").GetBoolean()
            || features.GetProperty("subscription_update").GetProperty("enabled").GetBoolean()
            || !features.GetProperty("subscription_cancel").GetProperty("enabled").GetBoolean()
            || S(features.GetProperty("subscription_cancel"), "mode") != "at_period_end")
            throw new ConflictException("billing_unavailable", "Error_BillingUnavailable");
        var session = await client.SendAsync(HttpMethod.Post, "billing_portal/sessions", new Dictionary<string, string>
        {
            ["customer"] = row.ProviderCustomerId, ["configuration"] = options.PortalConfigurationId,
            ["return_url"] = options.FrontendBaseUrl.TrimEnd('/') + "/?billing=return"
        }, ct, "portal-" + Guid.NewGuid().ToString("N"));
        return new(HostedUrl(S(session, "url"), "billing.stripe.com"));
    }
    public async Task<bool> ReceiveAsync(byte[] body, string signature, CancellationToken ct)
    {
        if (!options.Enabled || !StripeSignature.Verify(body, signature, options.WebhookSecret, Now)) return false;
        try
        {
            using var doc = JsonDocument.Parse(body);
            var e = doc.RootElement;
            if (e.GetProperty("livemode").GetBoolean() || !StripeClient.ValidId(S(e, "id"), "evt")) return false;
            if (!EventTypes.Contains(S(e, "type"))) return true;
            if (S(e, "api_version") != StripeClient.ApiVersion) return false;
            var id = S(e, "id");
            var now = Now;
            // Atomic deduplication also handles simultaneous Stripe deliveries.
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO billing_webhooks (environment, event_id, received_at, next_attempt_at, attempts)
                VALUES ({billing.Environment}, {id}, {now}, {now}, 0) ON CONFLICT DO NOTHING
                """, ct);
            return true;
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException) { return false; }
    }
    public async Task ProcessAsync(CancellationToken ct)
    {
        if (!options.Enabled) return;
        var now = Now;
        var events = await db.Set<BillingWebhook>().AsNoTracking().Where(x => x.Environment == billing.Environment
            && x.ProcessedAt == null && x.NextAttemptAt <= now).OrderBy(x => x.NextAttemptAt).Take(25).Select(x => x.EventId).ToArrayAsync(ct);
        foreach (var id in events)
        {
            try
            {
                db.ChangeTracker.Clear();
                await EventAsync(id, ct);
                await db.Set<BillingWebhook>().Where(x => x.Environment == billing.Environment && x.EventId == id)
                    .ExecuteUpdateAsync(s => s.SetProperty(x => x.ProcessedAt, (DateTimeOffset?)Now), ct);
            }
            catch (Exception ex) when (Recoverable(ex, ct))
            {
                db.ChangeTracker.Clear();
                var e = await db.Set<BillingWebhook>().SingleAsync(x => x.Environment == billing.Environment && x.EventId == id, ct);
                e.Retry(Now); await db.SaveChangesAsync(ct);
                Failure("event", ex);
            }
        }
        db.ChangeTracker.Clear();
        var attempts = await db.Set<BillingCheckout>().AsNoTracking().Where(x => x.Environment == billing.Environment
            && (x.Open || x.CancellationRequested && x.Status == "Completed") && !x.RequiresReview && x.NextAttemptAt <= now).OrderBy(x => x.NextAttemptAt).Take(25).Select(x => x.Id).ToArrayAsync(ct);
        foreach (var id in attempts) { db.ChangeTracker.Clear(); await TryCheckoutAsync(id, ct); }
        db.ChangeTracker.Clear();
        var purchases = await db.Set<HouseholdSubscription>().AsNoTracking().Where(x => x.Environment == billing.Environment && x.Provider == "stripe"
            && x.IsCurrent && x.NextSyncAt <= now)
            .OrderBy(x => x.NextSyncAt).Take(25).Select(x => x.Id).ToArrayAsync(ct);
        foreach (var id in purchases)
        {
            try { db.ChangeTracker.Clear(); await SyncPurchaseAsync(id, null, false, ct); }
            catch (Exception ex) when (Recoverable(ex, ct))
            {
                db.ChangeTracker.Clear();
                await db.Set<HouseholdSubscription>().Where(x => x.Id == id).ExecuteUpdateAsync(s => s.SetProperty(x => x.NextSyncAt, Now.AddMinutes(5)), ct);
                Failure("subscription", ex);
            }
        }
    }
    private async Task<BillingCheckoutView?> TryCheckoutAsync(Guid id, CancellationToken ct)
    {
        try { return await CheckoutAsync(id, ct); }
        catch (Exception ex) when (Recoverable(ex, ct))
        {
            changedUsers.Clear();
            db.ChangeTracker.Clear();
            var attempt = await db.Set<BillingCheckout>().SingleAsync(x => x.Id == id, ct);
            attempt.Defer(Now); await db.SaveChangesAsync(ct);
            Failure("checkout", ex);
            return null;
        }
    }
    private async Task<BillingCheckoutView> CheckoutAsync(Guid id, CancellationToken ct)
    {
        var h = await db.Set<BillingCheckout>().AsNoTracking().Where(x => x.Id == id && x.Environment == billing.Environment).Select(x => x.HouseholdId).SingleAsync(ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await LockAsync(h, ct);
        var a = await db.Set<BillingCheckout>().SingleAsync(x => x.Id == id, ct);
        await db.Entry(a).ReloadAsync(ct);
        if (!a.Open && a.Status == "Completed" && a.CancellationRequested && a.SessionId is not null)
        {
            var completedSession = await client.GetAsync("checkout/sessions", a.SessionId, ct);
            VerifySession(completedSession, a);
            var sub = S(completedSession, "subscription");
            var purchase = await db.Set<HouseholdSubscription>().SingleOrDefaultAsync(x => x.Environment == billing.Environment
                && x.Provider == "stripe" && x.ProviderSubscriptionId == sub && x.PayerUserId == a.PayerUserId && x.IsCurrent, ct);
            purchase?.RequestCancellation(Now);
            a.Close("CancellationRequested");
            await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            return new(id, a.Status, null, h);
        }
        if (!a.Open || a.RequiresReview) { await tx.CommitAsync(ct); return new(id, a.Status, null, h); }
        var consent = await ConsentAsync(a, ct);
        if (!consent) a.Cancel(Now);
        JsonElement session;
        if (a.SessionId is null)
        {
            // Stripe may prune idempotency records after 24h. Never recreate an ambiguous attempt later.
            if (Now - a.CreatedAt >= TimeSpan.FromHours(23))
            {
                a.Review();
                logger.LogWarning("Stripe checkout {CheckoutId} requires manual recovery after the idempotency window", a.Id);
                await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
                return new(id, a.Status, null, h);
            }
            StripeClient.ValidatePrice(await client.GetAsync("prices", a.PriceId, ct), a.PriceId);
            session = await client.SendAsync(HttpMethod.Post, "checkout/sessions", new Dictionary<string, string>
            {
                ["mode"] = "subscription", ["currency"] = "usd", ["adaptive_pricing[enabled]"] = "false", ["payment_method_types[0]"] = "card",
                ["line_items[0][price]"] = a.PriceId, ["line_items[0][quantity]"] = "1",
                ["client_reference_id"] = a.Id.ToString("N"), ["metadata[averio_checkout_id]"] = a.Id.ToString("N"),
                ["subscription_data[metadata][averio_checkout_id]"] = a.Id.ToString("N"),
                ["expires_at"] = a.CreatedAt.AddHours(2).ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture),
                ["automatic_tax[enabled]"] = "true", ["billing_address_collection"] = "required",
                ["success_url"] = options.FrontendBaseUrl.TrimEnd('/') + "/?billing=success",
                ["cancel_url"] = options.FrontendBaseUrl.TrimEnd('/') + "/?billing=cancel"
            }, ct, "checkout-" + a.Id.ToString("N"));
            a.Bind(S(session, "id"));
        }
        else session = await client.GetAsync("checkout/sessions", a.SessionId, ct);
        VerifySession(session, a);
        var state = S(session, "status");
        if (state == "open" && a.CancellationRequested)
        {
            session = await client.SendAsync(HttpMethod.Post, "checkout/sessions/" + a.SessionId + "/expire", new Dictionary<string, string>(), ct, "expire-" + a.Id.ToString("N"));
            VerifySession(session, a); state = S(session, "status");
        }
        if (state == "expired") a.Close("Expired");
        else if (state == "complete")
        {
            var subId = S(session, "subscription");
            var customer = S(session, "customer");
            if (!StripeClient.ValidId(subId, "sub") || !StripeClient.ValidId(customer, "cus")) throw new InvalidOperationException("Incomplete checkout relationship.");
            var purchase = await db.Set<HouseholdSubscription>().SingleOrDefaultAsync(x => x.Environment == billing.Environment && x.Provider == "stripe" && x.ProviderSubscriptionId == subId, ct);
            if (purchase is null)
            {
                if (await db.Set<HouseholdSubscription>().AnyAsync(x => x.Environment == billing.Environment && x.HouseholdId == h && x.IsCurrent, ct)) throw Changed();
                purchase = HouseholdSubscription.Create(h, a.PayerUserId, a.HouseholdLabel, billing.Environment, subId, customer, a.CreatedAt);
                db.Add(purchase);
            }
            if (purchase.HouseholdId != h || purchase.PayerUserId != a.PayerUserId || purchase.ProviderCustomerId != customer) throw new InvalidOperationException("Checkout ownership changed.");
            if (a.CancellationRequested) purchase.RequestCancellation(Now);
            await SyncLockedAsync(purchase, a, null, false, ct);
            a.Close(a.CancellationRequested ? "CancellationRequested" : "Completed");
        }
        else if (state != "open") throw new InvalidOperationException("Unknown Checkout Session state.");
        a.Defer(Now);
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        await PublishAsync(ct);
        var url = state == "open" && consent && !a.CancellationRequested ? HostedUrl(S(session, "url"), "checkout.stripe.com") : null;
        return new(id, a.Open ? "Open" : a.Status, url, h);
    }
    private async Task EventAsync(string id, CancellationToken ct)
    {
        // Re-fetch the authenticated event and current resources; never apply stale webhook snapshots.
        var e = await client.GetAsync("events", id, ct);
        if (S(e, "id") != id || e.GetProperty("livemode").GetBoolean() || S(e, "api_version") != StripeClient.ApiVersion)
            throw new InvalidOperationException("Stripe event version or mode mismatch.");
        var type = S(e, "type");
        if (!EventTypes.Contains(type)) return;
        var resource = e.GetProperty("data").GetProperty("object");
        if (type.StartsWith("checkout.session.", StringComparison.Ordinal))
        {
            var session = await client.GetAsync("checkout/sessions", S(resource, "id"), ct);
            if (!Guid.TryParse(S(session, "client_reference_id"), out var checkout)) return;
            var known = await db.Set<BillingCheckout>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == checkout && x.Environment == billing.Environment, ct);
            if (known is null) return;
            if (known.SessionId is not null && known.SessionId != S(session, "id")) throw new InvalidOperationException("Unrelated checkout.");
            // Bind from a verified event if the creation response was lost beyond the idempotency window.
            if (known.SessionId is null)
            {
                await using var tx = await db.Database.BeginTransactionAsync(ct);
                await LockAsync(known.HouseholdId, ct);
                var tracked = await db.Set<BillingCheckout>().SingleAsync(x => x.Id == checkout, ct);
                VerifySession(session, tracked); tracked.Bind(S(session, "id"));
                await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            }
            db.ChangeTracker.Clear(); await CheckoutAsync(checkout, ct); return;
        }
        string? invoiceId = null;
        string subId;
        var revoke = false;
        string? chargeCustomer = null;
        if (type.StartsWith("invoice.", StringComparison.Ordinal))
        {
            var invoice = await client.GetAsync("invoices", S(resource, "id"), ct);
            invoiceId = S(invoice, "id"); subId = S(invoice, "subscription");
        }
        else if (type.StartsWith("customer.subscription.", StringComparison.Ordinal)) subId = S(resource, "id");
        else
        {
            JsonElement charge;
            if (type == "charge.dispute.created")
            {
                var dispute = await client.GetAsync("disputes", S(resource, "id"), ct);
                if (S(dispute, "status") == "won") return;
                charge = await client.GetAsync("charges", S(dispute, "charge"), ct); revoke = true;
            }
            else
            {
                charge = await client.GetAsync("charges", S(resource, "id"), ct);
                revoke = charge.GetProperty("refunded").GetBoolean() && charge.GetProperty("amount_refunded").GetInt64() >= charge.GetProperty("amount").GetInt64();
                if (!revoke) return; // partial refunds do not revoke the whole subscription
            }
            if (!StripeClient.ValidId(S(charge, "invoice"), "in")) return;
            var invoice = await client.GetAsync("invoices", S(charge, "invoice"), ct);
            subId = S(invoice, "subscription");
            chargeCustomer = S(invoice, "customer");
            if (S(charge, "customer") != S(invoice, "customer")) throw new InvalidOperationException("Unrelated charge.");
        }
        if (!StripeClient.ValidId(subId, "sub")) return; // unrelated non-subscription account activity
        var row = await db.Set<HouseholdSubscription>().AsNoTracking().SingleOrDefaultAsync(x => x.Environment == billing.Environment && x.Provider == "stripe" && x.ProviderSubscriptionId == subId, ct);
        if (row is null)
        {
            var remote = await client.GetAsync("subscriptions", subId, ct);
            if (!Guid.TryParse(Metadata(remote), out var checkout)) return;
            if (!await db.Set<BillingCheckout>().AnyAsync(x => x.Id == checkout && x.Environment == billing.Environment, ct)) return;
            await CheckoutAsync(checkout, ct); db.ChangeTracker.Clear();
            row = await db.Set<HouseholdSubscription>().AsNoTracking().SingleOrDefaultAsync(x => x.Environment == billing.Environment && x.Provider == "stripe" && x.ProviderSubscriptionId == subId, ct);
            if (row is null) throw new InvalidOperationException("Subscription binding is not ready.");
        }
        db.ChangeTracker.Clear();
        if (revoke)
        {
            // Commit verified revocation independently: a cancellation outage cannot keep paid access alive.
            if (row.ProviderCustomerId != chargeCustomer) throw new InvalidOperationException("Unrelated refunded purchase.");
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await LockAsync(row.HouseholdId, ct);
            var tracked = await db.Set<HouseholdSubscription>().SingleAsync(x => x.Id == row.Id, ct);
            if (tracked.IsCurrent) tracked.Revoke(Now);
            await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            db.ChangeTracker.Clear();
        }
        await SyncPurchaseAsync(row.Id, invoiceId, revoke, ct);
    }
    private async Task SyncPurchaseAsync(Guid id, string? invoice, bool revoke, CancellationToken ct)
    {
        var h = await db.Set<HouseholdSubscription>().AsNoTracking().Where(x => x.Id == id).Select(x => x.HouseholdId).SingleAsync(ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await LockAsync(h, ct);
        var row = await db.Set<HouseholdSubscription>().SingleAsync(x => x.Id == id, ct);
        await db.Entry(row).ReloadAsync(ct);
        if (row.IsCurrent)
        {
            var remote = await client.GetAsync("subscriptions", row.ProviderSubscriptionId, ct);
            if (!Guid.TryParse(Metadata(remote), out var checkout)) throw new InvalidOperationException("Missing checkout binding.");
            var a = await db.Set<BillingCheckout>().SingleAsync(x => x.Id == checkout && x.Environment == billing.Environment, ct);
            await SyncLockedAsync(row, a, invoice, revoke, ct, remote);
            await db.SaveChangesAsync(ct);
        }
        await tx.CommitAsync(ct);
        await PublishAsync(ct);
    }
    private async Task SyncLockedAsync(HouseholdSubscription row, BillingCheckout a, string? invoiceId, bool revoke, CancellationToken ct, JsonElement? fetched = null)
    {
        if (!row.IsCurrent) return;
        var remote = fetched ?? await client.GetAsync("subscriptions", row.ProviderSubscriptionId, ct);
        VerifySubscription(remote, row, a);
        if (revoke) row.Revoke(Now);
        var consent = await ConsentForPurchaseAsync(row, ct);
        if (!consent) row.RequestCancellation(Now);
        if (consent && S(remote, "status") is "active" or "past_due"
            && !remote.GetProperty("cancel_at_period_end").GetBoolean() && row.ObserveRenewalResumed())
            BillingMetrics.Record("renewal_resumed", billing.Environment);
        var latest = S(remote, "latest_invoice");
        if (row.Status != SubscriptionStatus.Revoked)
        {
            if (invoiceId is not null && invoiceId != latest) await InvoiceAsync(row, a, invoiceId, false, ct);
            if (StripeClient.ValidId(latest, "in")) await InvoiceAsync(row, a, latest, true, ct);
        }
        var state = S(remote, "status");
        if (state is "canceled" or "incomplete_expired" || remote.GetProperty("cancel_at_period_end").GetBoolean())
        {
            var firstProviderCancellation = row.CancellationRequestedAt is null;
            row.RequestCancellation(Now, allowResume: true); row.ConfirmCancellation(Now);
            if (firstProviderCancellation) BillingMetrics.Record("cancellation_requested", billing.Environment);
        }
        if (row.CancellationRequestedAt.HasValue && state is not ("canceled" or "incomplete_expired"))
        {
            try
            {
                // Revocation and failed/pending purchases must not incur another charge. Paid active access is preserved locally.
                if (row.Status == SubscriptionStatus.Revoked || state is "incomplete" or "past_due" or "unpaid" || row.PaidThrough is null || row.PaidThrough <= Now)
                    remote = await client.SendAsync(HttpMethod.Delete, "subscriptions/" + row.ProviderSubscriptionId, null, ct);
                else if (!remote.GetProperty("cancel_at_period_end").GetBoolean())
                    remote = await client.SendAsync(HttpMethod.Post, "subscriptions/" + row.ProviderSubscriptionId,
                        new Dictionary<string, string> { ["cancel_at_period_end"] = "true" }, ct, "cancel-" + row.Id.ToString("N") + "-" + S(remote, "current_period_end"));
                VerifySubscription(remote, row, a);
                if (S(remote, "status") == "canceled" || remote.GetProperty("cancel_at_period_end").GetBoolean()) row.ConfirmCancellation(Now);
            }
            catch (Exception ex) when (Recoverable(ex, ct))
            {
                // Keep payment/revocation facts and cancellation intent even when the provider is unavailable.
                row.ScheduleSync(Now.AddMinutes(5)); Failure("cancellation", ex); return;
            }
        }
        row.ScheduleSync(Now.AddHours(6));
    }
    private async Task InvoiceAsync(HouseholdSubscription row, BillingCheckout a, string id, bool latest, CancellationToken ct)
    {
        var invoice = await client.GetAsync("invoices", id, ct);
        if (S(invoice, "customer") != row.ProviderCustomerId || S(invoice, "subscription") != row.ProviderSubscriptionId
            || S(invoice, "currency") != "usd" || invoice.GetProperty("total").GetInt64() != 990
            || S(invoice, "collection_method") != "charge_automatically" || S(invoice, "billing_reason") is not ("subscription_create" or "subscription_cycle"))
            throw new InvalidOperationException("Unexpected Stripe invoice.");
        var lines = invoice.GetProperty("lines");
        if (lines.GetProperty("has_more").GetBoolean() || lines.GetProperty("data").GetArrayLength() != 1) throw new InvalidOperationException("Unexpected invoice lines.");
        var line = lines.GetProperty("data")[0];
        if (S(line.GetProperty("price"), "id") != a.PriceId || line.GetProperty("quantity").GetInt32() != 1
            || line.GetProperty("proration").GetBoolean() || line.GetProperty("amount").GetInt64() != 990)
            throw new InvalidOperationException("Unexpected invoice price.");
        var end = DateTimeOffset.FromUnixTimeSeconds(line.GetProperty("period").GetProperty("end").GetInt64());
        var start = DateTimeOffset.FromUnixTimeSeconds(line.GetProperty("period").GetProperty("start").GetInt64());
        if (end - start < TimeSpan.FromDays(27) || end - start > TimeSpan.FromDays(32)) throw new InvalidOperationException("Unexpected service period.");
        if (S(invoice, "status") == "paid" && invoice.GetProperty("paid").GetBoolean()
            && !invoice.GetProperty("paid_out_of_band").GetBoolean() && invoice.GetProperty("amount_paid").GetInt64() == 990)
        {
            var charge = await client.GetAsync("charges", S(invoice, "charge"), ct);
            if (!charge.GetProperty("paid").GetBoolean() || !charge.GetProperty("captured").GetBoolean()
                || charge.GetProperty("amount").GetInt64() != 990 || S(charge, "currency") != "usd"
                || S(charge, "invoice") != id || S(charge, "customer") != row.ProviderCustomerId)
                throw new InvalidOperationException("Unverified invoice payment.");
            if (charge.GetProperty("refunded").GetBoolean() || charge.GetProperty("disputed").GetBoolean()) row.Revoke(Now);
            if (row.Status != SubscriptionStatus.Revoked)
            {
                var activate = row.PaidThrough is null;
                row.RecordPayment(end);
                if (activate)
                {
                    BillingMetrics.Record("payment_verified", billing.Environment);
                    var recipients = await db.HouseholdMembers.Where(x => x.HouseholdId == row.HouseholdId && x.LeftAtUtc == null).ToArrayAsync(ct);
                    foreach (var member in recipients)
                    {
                        db.UserNotifications.Add(Averio.Domain.Notifications.UserNotification.Create(member.UserId,
                            row.HouseholdId, member.Id, "PremiumActivated", row.Id, "activation", Now));
                        changedUsers.Add(member.UserId);
                    }
                }
            }
        }
        else if (latest && S(invoice, "status") is "open" or "uncollectible" && invoice.GetProperty("attempted").GetBoolean())
        {
            var wasPastDue = row.Status == SubscriptionStatus.PastDue;
            row.RecordRenewalFailure(start);
            if (!wasPastDue && row.Status == SubscriptionStatus.PastDue) BillingMetrics.Record("renewal_payment_failed", billing.Environment);
        }
    }
    private static void VerifySubscription(JsonElement remote, HouseholdSubscription row, BillingCheckout a)
    {
        if (S(remote, "id") != row.ProviderSubscriptionId || remote.GetProperty("livemode").GetBoolean()
            || S(remote, "customer") != row.ProviderCustomerId || Metadata(remote) != a.Id.ToString("N")
            || row.HouseholdId != a.HouseholdId || row.PayerUserId != a.PayerUserId || S(remote, "currency") != "usd"
            || remote.GetProperty("trial_start").ValueKind != JsonValueKind.Null)
            throw new InvalidOperationException("Unrelated Stripe subscription.");
        var items = remote.GetProperty("items");
        if (items.GetProperty("has_more").GetBoolean() || items.GetProperty("data").GetArrayLength() != 1
            || items.GetProperty("data")[0].GetProperty("quantity").GetInt32() != 1) throw new InvalidOperationException("Unexpected subscription items.");
        StripeClient.ValidatePrice(items.GetProperty("data")[0].GetProperty("price"), a.PriceId, requireActive: false);
    }
    private static void VerifySession(JsonElement session, BillingCheckout a)
    {
        if (!StripeClient.ValidId(S(session, "id"), "cs_test") || a.SessionId is not null && S(session, "id") != a.SessionId
            || session.GetProperty("livemode").GetBoolean() || S(session, "mode") != "subscription"
            || S(session, "client_reference_id") != a.Id.ToString("N") || Metadata(session) != a.Id.ToString("N"))
            throw new InvalidOperationException("Unrelated Stripe checkout.");
    }
    private Task<bool> ConsentAsync(BillingCheckout a, CancellationToken ct) => db.HouseholdMembers.AsNoTracking().AnyAsync(m => m.HouseholdId == a.HouseholdId
        && m.UserId == a.PayerUserId && m.LeftAtUtc == null && db.Households.Any(h => h.Id == m.HouseholdId && h.ArchivedAtUtc == null)
        && db.Set<HouseholdBillingManager>().Any(b => b.HouseholdId == m.HouseholdId && b.ManagerUserId == a.PayerUserId), ct);
    private Task<bool> ConsentForPurchaseAsync(HouseholdSubscription row, CancellationToken ct) => db.HouseholdMembers.AsNoTracking().AnyAsync(m => m.HouseholdId == row.HouseholdId
        && m.UserId == row.PayerUserId && m.LeftAtUtc == null && db.Households.Any(h => h.Id == row.HouseholdId && h.ArchivedAtUtc == null), ct);
    private Task LockAsync(Guid id, CancellationToken ct) => db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM households WHERE id = {id} FOR UPDATE", ct);
    private static ConflictException Changed() => new("billing_changed", "Error_BillingChanged");
    private static string S(JsonElement e, string name) => e.TryGetProperty(name, out var v)
        ? v.ValueKind == JsonValueKind.String ? v.GetString()! : v.ValueKind == JsonValueKind.Number ? v.GetRawText() : "" : "";
    private static string Metadata(JsonElement e) => e.TryGetProperty("metadata", out var m) ? S(m, "averio_checkout_id") : "";
    private static string HostedUrl(string value, string host) => Uri.TryCreate(value, UriKind.Absolute, out var uri)
        && uri.Scheme == "https" && uri.Host == host && uri.UserInfo.Length == 0 ? value : throw new InvalidOperationException("Invalid hosted billing URL.");
    private static bool Recoverable(Exception ex, CancellationToken ct) => !ct.IsCancellationRequested && ex is not OutOfMemoryException;
    private async Task PublishAsync(CancellationToken ct)
    {
        foreach (var user in changedUsers)
        {
            try { await changes.ChangedAsync(user, ct); }
            catch (Exception ex) when (Recoverable(ex, ct)) { Failure("activation-signal", ex); }
        }
        changedUsers.Clear();
    }
    private void Failure(string operation, Exception ex) => logger.LogWarning("Stripe {Operation} deferred. ExceptionType={ExceptionType}", operation, ex.GetType().Name);
}
