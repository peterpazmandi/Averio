using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Application.Receipts;
using Averio.Infrastructure.Persistence;
using Averio.Infrastructure.Receipts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SkiaSharp;

internal static class ReceiptRolloutVerification
{
    public static async Task RunAsync(ServiceProvider provider, MutableCurrentUser user, Fixture f, DateTimeOffset now)
    {
        var clock = new MutableTimeProvider(now);
        var options = new ReceiptOptions { Enabled = true, DailyUploadLimit = 100, RetainPostedImages = true };
        var grants = new Averio.Application.Entitlements.HouseholdEntitlementOptions();
        var entitlements = new Averio.Application.Entitlements.HouseholdEntitlements(grants, options, clock);
        var documents = new Documents();
        using var bitmap = new SKBitmap(64, 48); bitmap.Erase(SKColors.Blue);
        using var png = bitmap.Encode(SKEncodedImageFormat.Png, 100);
        var image = png.ToArray();
        ReceiptHandler Handler(IServiceProvider s) => new(user, s.GetRequiredService<IHouseholdRepository>(),
            s.GetRequiredService<IReceiptRepository>(), new ReceiptImageNormalizer(), documents, s.GetRequiredService<IUnitOfWork>(), options, clock, entitlements: entitlements);
        async Task<ReceiptScanResult> Upload(Guid op)
        { using var s = provider.CreateScope(); return await Handler(s.ServiceProvider).UploadAsync(f.HouseholdId, op, new MemoryStream(image), default); }
        async Task<ReceiptCapabilities> Usage()
        { using var s = provider.CreateScope(); return await Handler(s.ServiceProvider).CapabilitiesAsync(f.HouseholdId, default); }
        user.UserId = f.OwnerUserId;
        var initial = await Usage();
        options.FreeMonthlyLimit = initial.MonthlyUsed + 1;
        async Task<ReceiptScanResult?> Admit(Guid op)
        { try { return await Upload(op); } catch (BusinessRuleException ex) when (ex.Code == "receipt_monthly_limit") { return null; } }
        var operations = new[] { Guid.NewGuid(), Guid.NewGuid() };
        var results = await Task.WhenAll(operations.Select(Admit));
        Check(results.Count(x => x is not null) == 1 && (await Usage()).MonthlyUsed == initial.MonthlyUsed + 1, "Concurrent admission exceeded quota");
        var index = Array.FindIndex(results, x => x is not null);
        var accepted = results[index]!;
        options.Enabled = false;
        Check((await Upload(operations[index])).Id == accepted.Id && documents.Puts == 1, "Lost-response retry while disabled/quota exhausted was charged twice");
        options.Enabled = true;
        // The shared Premium grant removes the cap even with a legacy paid count of one.
        options.PaidMonthlyLimit = 1;
        grants.PremiumHouseholds[f.HouseholdId] = now.AddHours(1);
        Check((await Usage()).MonthlyLimit is null, "Paid receipt grant must be unlimited");
        var second = await Upload(Guid.NewGuid());
        using (var scope = provider.CreateScope())
        {
            var handler = Handler(scope.ServiceProvider);
            var duplicate = await handler.GetAsync(f.HouseholdId, second.Id, default);
            Check(duplicate.PossibleDuplicate && duplicate.MatchingReceiptId == accepted.Id, "Same uploader duplicate link missing");
            Check((await handler.ListAsync(f.HouseholdId, 0, default)).Single(s => s.Id == accepted.Id).PossibleDuplicate, "Inbox duplicate missing");
        }
        user.UserId = f.MemberUserId;
        var privateScan = await Upload(Guid.NewGuid());
        Check(!privateScan.PossibleDuplicate, "Duplicate warning disclosed another member's image");
        using (var scope = provider.CreateScope())
        {
            var handler = Handler(scope.ServiceProvider);
            await Reject<NotFoundException>(() => handler.GetAsync(f.HouseholdId, accepted.Id, default));
            await Reject<NotFoundException>(() => handler.DeleteImageAsync(f.HouseholdId, accepted.Id, accepted.Version, default));
        }
        user.UserId = f.OwnerUserId;
        grants.PremiumHouseholds[f.HouseholdId] = now;
        Check(await Admit(Guid.NewGuid()) is null, "Expired entitlement allowed another upload");
        // Fill exactly the existing usage, then fail one reservation through the
        // real result fence. Exactly one concurrent replacement may use its slot.
        options.FreeMonthlyLimit = (await Usage()).MonthlyUsed;
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var token = Guid.NewGuid();
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE receipt_scans SET status = 'Processing', attempts = 1,
                    lease_token = {token}, lease_until = {now.AddMinutes(2)}
                WHERE id = {accepted.Id}
                """);
            Check(await scope.ServiceProvider.GetRequiredService<IReceiptRepository>()
                .FinishAsync(accepted.Id, token, now, null, "invalid_extraction", false, default), "Failure transition rejected");
        }
        Check((await Usage()).MonthlyUsed == options.FreeMonthlyLimit - 1, "Failed scan did not free its slot");
        var replacements = await Task.WhenAll(Admit(Guid.NewGuid()), Admit(Guid.NewGuid()));
        Check(replacements.Count(scan => scan is not null) == 1
            && (await Usage()).MonthlyUsed == options.FreeMonthlyLimit, "Released quota slot admitted multiple replacements");
        var reset = ReceiptOptions.MonthStart(now).AddMonths(1);
        clock.Advance(reset - now);
        Check((await Usage()).MonthlyUsed == 0 && (await Usage()).ResetsAt == reset.AddMonths(1), "UTC monthly reset excludes prior month");
        Check(await Admit(Guid.NewGuid()) is not null, "New month did not restore allowance");
        Console.WriteLine("PASS receipt monthly quota race, retry, entitlement expiry/reset and uploader-only duplicate warnings");
    }
    private sealed class Documents : IReceiptDocumentStore
    {
        public int Puts;
        public Task PutAsync(string key, byte[] data, CancellationToken ct) { Interlocked.Increment(ref Puts); return Task.CompletedTask; }
        public Task<byte[]> GetAsync(string key, CancellationToken ct) => throw new NotSupportedException();
        public Task DeleteAsync(string key, CancellationToken ct) => Task.CompletedTask;
    }
    private static void Check(bool value, string message) { if (!value) throw new Exception(message); }
    private static async Task Reject<T>(Func<Task> action) where T : Exception
    { try { await action(); } catch (T) { return; } throw new Exception($"Expected {typeof(T).Name}"); }
}

