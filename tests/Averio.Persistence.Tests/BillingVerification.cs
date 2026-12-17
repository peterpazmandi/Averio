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
        try
        {
            user.UserId = f.OwnerUserId;
            Check(!(await Read()).CanManageBilling, "Ownership alone is not consent to pay");
            using (var scope = provider.CreateScope())
                await scope.ServiceProvider.GetRequiredService<BillingHandler>().NominateAsync(f.HouseholdId, f.MemberId, Guid.Empty, ct);
            user.UserId = f.MemberUserId;
            var nomination = await Read();
            using (var scope = provider.CreateScope())
                await scope.ServiceProvider.GetRequiredService<BillingHandler>().AcceptAsync(f.HouseholdId, nomination.Version, ct);
            Check((await Read()).CanManageBilling, "Active nominee explicitly accepts billing authority");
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
                    && !purchase.CanRequestCancellation, "Former-payer view identifies purchases and reflects cancellation state");
            }
            using (var scope = provider.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var row = await db.Set<HouseholdSubscription>().SingleAsync(x => x.Id == paid.Id, ct);
                row.Revoke(now); await db.SaveChangesAsync(ct);
                Check(!(await scope.ServiceProvider.GetRequiredService<IHouseholdEntitlements>().GetAsync(f.HouseholdId, ct)).Premium,
                    "Revoked persistent access is Free without deleting records");
            }
            user.UserId = Guid.NewGuid();
            await Reject<NotFoundException>(() => Read());
        }
        finally
        {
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
