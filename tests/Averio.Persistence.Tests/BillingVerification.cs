using Averio.Application.Billing;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Application.Entitlements;
using Averio.Domain.Billing;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

internal static class BillingVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture f, DateTimeOffset now)
    {
        var ct = CancellationToken.None;
        async Task<HouseholdBillingView> Read()
        {
            using var scope = provider.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<BillingHandler>().GetAsync(f.HouseholdId, ct);
        }
        async Task Interest(Guid householdId, bool interested)
        {
            using var scope = provider.CreateScope();
            await scope.ServiceProvider.GetRequiredService<BillingHandler>().RecordEngagementAsync(
                householdId, interested ? "premium_interest" : "premium_interest_withdrawn", ct);
        }

        async Task Beta(string stage, Guid? requestId = null)
        {
            using var scope = provider.CreateScope();
            await scope.ServiceProvider.GetRequiredService<BillingHandler>().RecordEngagementAsync(f.HouseholdId, stage, ct, requestId);
        }

        async Task ClearTrials()
        {
            using var scope = provider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM premium_beta_requests WHERE household_id = {f.HouseholdId}", ct);
        }

        var clock = (MutableTimeProvider)provider.GetRequiredService<TimeProvider>();
        async Task<DateTimeOffset?> Approve(Guid id, string environment = "sandbox")
        {
            using var scope = provider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            return await db.Database.SqlQuery<DateTimeOffset?>(
                $"SELECT approve_premium_beta({id}, {environment}, {clock.GetUtcNow()}) AS \"Value\"").SingleAsync(ct);
        }
        try
        {
            user.UserId = f.OwnerUserId;
            var initial = await Read();
            Check(!initial.PremiumInterestRegistered, "Interest requires explicit consent");
            Check(!initial.PremiumBetaRequested && !initial.CanRegisterPremiumInterest, "No automatic beta request or price question");
            await Reject<NotFoundException>(() => Beta("premium_beta_viewed"));
            await Reject<ConflictException>(() => Interest(f.HouseholdId, true));
            user.UserId = Guid.NewGuid();
            await Reject<NotFoundException>(() => Beta("premium_beta_requested"));
            user.UserId = f.MemberUserId;
            await Beta("premium_beta_requested");
            user.UserId = f.OwnerUserId;
            await Beta("premium_beta_requested");
            var pending = await Read();
            Check(pending.PremiumBetaRequested && !pending.Premium && !pending.PremiumInterestRegistered,
                "A shared request cannot grant access or indicate willingness to pay");
            var original = pending.WithdrawableBetaRequestId!.Value;
            await Beta("premium_beta_withdrawn", original);
            Check(await Approve(original) is null, "A withdrawn request cannot be approved");
            await Task.WhenAll(Beta("premium_beta_requested"), Beta("premium_beta_requested"));
            var request = (await Read()).WithdrawableBetaRequestId!.Value;
            await Reject<ConflictException>(() => Beta("premium_beta_withdrawn", original));
            user.UserId = f.MemberUserId;
            Check((await Read()).WithdrawableBetaRequestId is null, "Other members cannot see the withdrawal token");
            await Reject<ForbiddenException>(() => Beta("premium_beta_withdrawn", request));
            user.UserId = f.OwnerUserId;
            Check(await Approve(request, "production") is null, "No cross-environment approval");
            Check(await Approve(request) == now.AddDays(30), "Operator approves exactly 30 days");
            Check(await Approve(request) is null, "Repeat approval cannot extend access");
            await Reject<ConflictException>(() => Beta("premium_beta_requested"));
            clock.Advance(TimeSpan.FromDays(14) - TimeSpan.FromSeconds(1));
            var trial = await Read();
            Check(trial.Premium && !trial.PremiumBetaRequested && !trial.CanRegisterPremiumInterest,
                "Manual approval replaces pending status and delays the price question");
            clock.Advance(TimeSpan.FromSeconds(1));
            Check((await Read()).CanRegisterPremiumInterest, "Eligibility starts after 14 days without page tracking");
            await Beta("premium_question_shown");
            await Beta("premium_interest_declined");
            var no = await Read();
            Check(no.PremiumInterestDeclined && !no.PremiumInterestRegistered, "Explicit no is separate from silence");
            await Interest(f.HouseholdId, false);
            Check(!(await Read()).PremiumInterestDeclined, "Members can clear their response");
            await Interest(f.HouseholdId, true);
            await Interest(f.HouseholdId, true);
            var registered = await Read();
            Check(registered.PremiumInterestRegistered && registered.Premium == trial.Premium
                && registered.SubscriptionId == initial.SubscriptionId, "Repeated interest changes no access or subscription");
            await Reject<NotFoundException>(() => Interest(Guid.NewGuid(), true));
            user.UserId = f.MemberUserId;
            Check(!(await Read()).PremiumInterestRegistered, "Interest stays private between members");
            await Interest(f.HouseholdId, true);
            await Interest(f.HouseholdId, false);
            await Interest(f.HouseholdId, false);
            Check(!(await Read()).PremiumInterestRegistered, "Withdrawal is idempotent");
            user.UserId = Guid.NewGuid();
            await Reject<NotFoundException>(() => Interest(f.HouseholdId, false));
            user.UserId = f.OwnerUserId;
            Check((await Read()).PremiumInterestRegistered, "Others cannot withdraw the owner's interest");
            await Interest(f.HouseholdId, false);
            using (var scope = provider.CreateScope())
                await Reject<NotFoundException>(() => scope.ServiceProvider.GetRequiredService<BillingHandler>()
                    .RecordEngagementAsync(f.HouseholdId, "arbitrary-user-data", ct));
            clock.Advance(TimeSpan.FromDays(16));
            var expired = await Read();
            Check(!expired.Premium && expired.CanRequestPremiumBeta && !expired.PremiumBetaRequested
                && expired.CanRegisterPremiumInterest, "Exclusive expiry preserves completed trial eligibility");
            using (var scope = provider.CreateScope())
            {
                var history = await scope.ServiceProvider.GetRequiredService<IPremiumBeta>()
                    .HistoryAsync(f.HouseholdId, now.AddDays(29), ct);
                Check(history.EligibleGrantId is null, "One day of overlap is insufficient");
            }
            await Beta("premium_beta_requested");
            var next = (await Read()).WithdrawableBetaRequestId!.Value;
            Check(await Approve(next) is not null, "Reapplications have their own approval");
            using (var scope = provider.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                await db.Database.ExecuteSqlInterpolatedAsync(
                    $"UPDATE premium_beta_requests SET revoked_at = {clock.GetUtcNow()} WHERE id = {next}", ct);
            }
            Check(!(await Read()).Premium, "Revocation ends access without requiring a Premium visit");
            // Rewinding into a previously expired grant would contaminate the independent payment checks.
            await ClearTrials();
            clock.Advance(now - clock.GetUtcNow());
            Check(!(await Read()).Premium, "Payment fixture starts without a trial entitlement");
            Check(initial.SuccessfulReceiptScans >= 0 && initial.ReceiptUsageMonth == Averio.Application.Receipts.ReceiptOptions.MonthStart(now),
                "Billing usage is a UTC-month successful-scan observation");
            Check(!initial.CanManageBilling && initial.CanNominate && !initial.CanAccept && !initial.CanStartCheckout
                && !initial.CheckoutEnabled && initial.BillingEnvironment == "sandbox" && initial.CurrentCheckoutId is null,
                "Owner sees safe default-off billing actions without implied consent or a checkout");
            using (var scope = provider.CreateScope())
                await scope.ServiceProvider.GetRequiredService<BillingHandler>().NominateAsync(f.HouseholdId, f.MemberId, Guid.Empty, ct);
            user.UserId = f.MemberUserId;
            var nomination = await Read();
            Check(nomination.CanAccept && !nomination.CanNominate && !nomination.CanStartCheckout,
                "Only the nominee receives acceptance and never inherits owner nomination rights");
            using (var scope = provider.CreateScope())
                await scope.ServiceProvider.GetRequiredService<BillingHandler>().AcceptAsync(f.HouseholdId, nomination.Version, ct);
            Check((await Read()).CanManageBilling, "Active nominee explicitly accepts billing authority");
            var stripe = provider.GetRequiredService<StripeOptions>();
            stripe.Enabled = true;
            try
            {
                await Reject<ConflictException>(() => Interest(f.HouseholdId, true));
                await Reject<ConflictException>(() => Beta("premium_beta_requested"));
                var accepted = await Read();
                Check(accepted.IsBillingManager && accepted.CanStartCheckout && !accepted.CanOpenPortal,
                    "Accepted manager may start sandbox checkout but has no portal before a purchase");
                user.UserId = f.OwnerUserId;
                Check(!(await Read()).CanStartCheckout, "Ownership cannot substitute for accepted payment authority");
                using (var scope = provider.CreateScope())
                {
                    var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                    db.Add(BillingCheckout.Create(f.HouseholdId, f.OwnerUserId, "Test household", "sandbox", "price_fixture", now));
                    await db.SaveChangesAsync(ct);
                }
                user.UserId = f.MemberUserId;
                var reserved = await Read();
                Check(!reserved.CanStartCheckout && reserved.CurrentCheckoutId is null && reserved.CurrentCheckoutStatus is null,
                    "Another payer's open checkout blocks replacement without exposing its identifier");
                user.UserId = f.OwnerUserId;
                Check((await Read()).CurrentCheckoutId.HasValue, "Original payer can recover their own open attempt");
            }
            finally
            {
                stripe.Enabled = false; user.UserId = f.MemberUserId;
                using var scope = provider.CreateScope();
                await scope.ServiceProvider.GetRequiredService<AverioDbContext>().Set<BillingCheckout>()
                    .Where(x => x.HouseholdId == f.HouseholdId).ExecuteDeleteAsync(ct);
            }
            var acceptedVersion = (await Read()).Version;
            using (var scope = provider.CreateScope())
                await Reject<ForbiddenException>(() => scope.ServiceProvider.GetRequiredService<BillingHandler>()
                    .NominateAsync(f.HouseholdId, f.OwnerMemberId, acceptedVersion, ct));
            var paid = HouseholdSubscription.Create(f.HouseholdId, f.OwnerUserId, "Test household", "sandbox",
                "test_subscription", "test_customer", now);
            paid.RecordPayment(now.AddMonths(1));
            using (var scope = provider.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                db.Add(paid); await db.SaveChangesAsync(ct);
            }
            var replacementManagerView = await Read();
            Check(!replacementManagerView.CanManageBilling && replacementManagerView.PayerUserId is null,
                "Replacement manager never inherits another payer's purchase or identity");
            Check(replacementManagerView.Premium && replacementManagerView.ReceiptMonthlyLimit is null
                && replacementManagerView.PaidThrough == now.AddMonths(1) && !replacementManagerView.CanOpenPortal
                && !replacementManagerView.CanStartCheckout,
                "Household entitlement and paid boundary do not expose another payer's portal or duplicate checkout");
            using (var scope = provider.CreateScope())
            {
                var access = await scope.ServiceProvider.GetRequiredService<IHouseholdEntitlements>().GetAsync(f.HouseholdId, ct);
                Check(access.Premium && access.ReceiptMonthlyLimit is null, "Database subscription grants household Premium");
                var production = new BillingOptions { Environment = "production" };
                var repository = scope.ServiceProvider.GetRequiredService<IHouseholdBillingRepository>();
                Check(await repository.CurrentAsync(f.HouseholdId, production.Environment, ct) is null, "Sandbox cannot activate production");
                await Reject<ForbiddenException>(() => scope.ServiceProvider.GetRequiredService<BillingHandler>().RequestCancellationAsync(f.HouseholdId, paid.Id, ct));
            }
            using (var scope = provider.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                db.Add(HouseholdSubscription.Create(f.HouseholdId, f.MemberUserId, "Test household", "sandbox",
                    "duplicate", "other", now));
                await Reject<DbUpdateException>(() => db.SaveChangesAsync(ct));
            }
            user.UserId = f.OwnerUserId;
            var payerView = await Read();
            Check(payerView.CanManageBilling && payerView.PayerUserId == f.OwnerUserId,
                "Original payer keeps their billing administration and identity");
            using (var scope = provider.CreateScope())
                await Reject<ConflictException>(() => scope.ServiceProvider.GetRequiredService<BillingHandler>()
                    .RequestCancellationAsync(f.HouseholdId, Guid.NewGuid(), ct));
            Check(!(await Read()).CancellationRequested, "Stale cancellation target cannot cancel a replacement purchase");
            using (var scope = provider.CreateScope())
                await scope.ServiceProvider.GetRequiredService<BillingHandler>().RequestCancellationAsync(f.HouseholdId, paid.Id, ct);
            var requested = await Read();
            Check(requested.CancellationRequested && !requested.CancellationConfirmed && !requested.CanRequestCancellation
                && requested.AccessUntil == now.AddMonths(1), "Durable intent does not falsely confirm provider cancellation");
            using (var scope = provider.CreateScope())
            {
                var purchases = await scope.ServiceProvider.GetRequiredService<PayerBillingHandler>().ListAsync(0, ct);
                var purchase = purchases.Single(x => x.Id == paid.Id);
                Check(purchase.HouseholdLabel == "Test household" && purchase.AccessUntil == now.AddMonths(1)
                    && !purchase.CanRequestCancellation && purchase.IsCurrent && !purchase.CanOpenPortal,
                    "Self-only purchase flags reflect currentness, cancellation and disabled provider access");
            }
            using (var scope = provider.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var row = await db.Set<HouseholdSubscription>().SingleAsync(x => x.Id == paid.Id, ct);
                row.Revoke(now); await db.SaveChangesAsync(ct);
                Check(!(await scope.ServiceProvider.GetRequiredService<IHouseholdEntitlements>().GetAsync(f.HouseholdId, ct)).Premium,
                    "Revoked persistent access is Free without deleting records");
            }
            Check((await Read()).CanRequestPremiumBeta, "A revoked historical purchase does not bar beta access");
            user.UserId = Guid.NewGuid();
            await Reject<NotFoundException>(() => Read());
        }
        finally
        {
            await ClearTrials();
            clock.Advance(now - clock.GetUtcNow());
            user.UserId = f.OwnerUserId;
            using var scope = provider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            await db.Set<HouseholdSubscription>().Where(x => x.HouseholdId == f.HouseholdId).ExecuteDeleteAsync(ct);
            await db.Set<HouseholdBillingManager>().Where(x => x.HouseholdId == f.HouseholdId).ExecuteDeleteAsync(ct);
        }
        Console.WriteLine("PASS persistent subscriptions, billing consent, payer privacy, environment isolation and duplicate guard");
    }
    private static void Check(bool success, string message) { if (!success) throw new Exception(message); }
    private static async Task Reject<T>(Func<Task> action) where T : Exception
    { try { await action(); } catch (T) { return; } throw new Exception($"Expected {typeof(T).Name}"); }
}
