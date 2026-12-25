using System.Collections.Concurrent;
using System.Text.Json;
using Averio.Application.Common.Abstractions;
using Averio.Application.Common.Exceptions;
using Averio.Application.Receipts;
using Averio.Domain.Receipts;
using Averio.Infrastructure.Persistence;
using Averio.Infrastructure.Receipts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SkiaSharp;

internal static class ReceiptVerification
{
    public static async Task RunAsync(ServiceProvider provider, MutableCurrentUser user, Fixture f, DateTimeOffset now)
    {
        var clock = new MutableTimeProvider(now);
        var options = new ReceiptOptions { Enabled = true, DailyUploadLimit = 20, FreeMonthlyLimit = 100 };
        var store = new Documents();
        var extract = new Extractor();
        var signals = new ProcessingSignal();
        using var bitmap = new SKBitmap(64, 48); bitmap.Erase(SKColors.White);
        using var png = bitmap.Encode(SKEncodedImageFormat.Png, 100);
        var image = png.ToArray();
        ReceiptHandler Handler(IServiceProvider s) => new(user, s.GetRequiredService<IHouseholdRepository>(),
            s.GetRequiredService<IReceiptRepository>(), new ReceiptImageNormalizer(), store, s.GetRequiredService<IUnitOfWork>(), options, clock, processing: signals,
            accountAccess: s.GetRequiredService<IAccountRepository>(), labelAccess: s.GetRequiredService<ILabelRepository>());
        ReceiptProcessor Processor(IServiceProvider s) => new(s.GetRequiredService<IReceiptRepository>(), store, extract, options, clock);
        async Task<ReceiptScanResult> Upload(Guid operation)
        { using var s = provider.CreateScope(); return await Handler(s.ServiceProvider).UploadAsync(f.HouseholdId, operation, new MemoryStream(image), default); }
        async Task<ReceiptScanResult> Get(Guid id)
        { using var s = provider.CreateScope(); return await Handler(s.ServiceProvider).GetAsync(f.HouseholdId, id, default); }
        async Task<int> Usage()
        { using var s = provider.CreateScope(); return (await Handler(s.ServiceProvider).CapabilitiesAsync(f.HouseholdId, default)).MonthlyUsed; }
        async Task Discard(ReceiptScanResult scan)
        { using var s = provider.CreateScope(); await Handler(s.ServiceProvider).DiscardAsync(f.HouseholdId, scan.Id, scan.Version, default); }
        async Task<ReceiptScan?> Claim(DateTimeOffset at)
        { using var s = provider.CreateScope(); return await s.ServiceProvider.GetRequiredService<IReceiptRepository>().ClaimAsync(at, default); }
        async Task<DateTimeOffset?> NextProcessingAt(DateTimeOffset at)
        { using var s = provider.CreateScope(); return await s.ServiceProvider.GetRequiredService<IReceiptRepository>().NextProcessingAtAsync(at, default); }
        async Task<bool> Finish(ReceiptScan scan, DateTimeOffset at, bool transient)
        { using var s = provider.CreateScope(); return await s.ServiceProvider.GetRequiredService<IReceiptRepository>().FinishAsync(scan.Id, scan.LeaseToken!.Value, at, null, "timeout", transient, default); }
        int before;
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            before = await db.Transactions.CountAsync();
            Check(!db.Database.HasPendingModelChanges(), "receipt migration matches model");
        }
        var op = Guid.NewGuid();
        var initialUsage = await Usage();
        var first = await Upload(op);
        Check(await Usage() == initialUsage + 1, "pending scan reserves one monthly slot");
        Check(signals.Count == 1 && await NextProcessingAt(now) == now, "upload signals durable queued work");
        Check((await Upload(op)).Id == first.Id && store.Puts == 1 && signals.Count == 2, "idempotent upload wakes pending work");
        var raceOp = Guid.NewGuid();
        var race = await Task.WhenAll(Upload(raceOp), Upload(raceOp));
        Check(race[0].Id == race[1].Id && store.Puts == 2, "concurrent idempotent admission");
        await Discard(await Get(race[0].Id));
        Check(await Usage() == initialUsage + 1, "discarding unprocessed work releases its reservation");
        user.UserId = f.MemberUserId;
        await Reject<NotFoundException>(() => Get(first.Id));
        using (var scope = provider.CreateScope())
        {
            var handler = Handler(scope.ServiceProvider);
            Check((await handler.ListAsync(f.HouseholdId, 0, default)).Count == 0, "private list");
            await Reject<NotFoundException>(() => handler.ImageAsync(f.HouseholdId, first.Id, default));
        }
        user.UserId = f.OwnerUserId;
        using (var scope = provider.CreateScope())
            await Reject<NotFoundException>(() => Handler(scope.ServiceProvider).GetAsync(Guid.NewGuid(), first.Id, default));
        var claims = await Task.WhenAll(Claim(now), Claim(now));
        Check(claims.Count(x => x != null) == 1, "one concurrent claimant");
        var initial = claims.Single(x => x != null)!;
        Check(await NextProcessingAt(now) == now.AddMinutes(2), "startup recovery sees the unexpired lease");
        var reclaimed = (await Claim(now.AddMinutes(3)))!;
        Check(reclaimed.Id == first.Id && reclaimed.Attempts == 2, "expired lease reclaimed");
        Check(!await Finish(initial, now.AddMinutes(3), true), "old lease fenced");
        Check(await Finish(reclaimed, now.AddMinutes(3), true), "retry queued");
        Check(await Usage() == initialUsage + 1, "automatic retries retain exactly one reservation");
        Check(await Claim(now.AddMinutes(3)) == null, "backoff respected");
        Check(await NextProcessingAt(now.AddMinutes(3)) == now.AddMinutes(4), "recovery sees the durable retry deadline");
        Check((await Claim(now.AddMinutes(5)))!.Attempts == 3, "retry budget");
        Check(await NextProcessingAt(now.AddMinutes(5)) == now.AddMinutes(7), "final attempt still has a recovery deadline");
        Check(await Claim(now.AddMinutes(8)) == null && (await Get(first.Id)).Status == "Failed", "final crash terminal");
        Check(await Usage() == initialUsage, "exhausted scan attempts do not consume the monthly allowance");
        Check(await NextProcessingAt(now.AddMinutes(8)) is null, "terminal scans do not schedule database checks");
        var ready = await Upload(Guid.NewGuid());
        using (var scope = provider.CreateScope()) Check(await Processor(scope.ServiceProvider).ProcessNextAsync(default), "worker processed");
        var result = await Get(ready.Id);
        Check(await Usage() == initialUsage + 1, "successful extraction consumes one slot");
        Check(result.Status == "Ready" && result.Draft!.Total == "9.00" && result.Draft.Lines[1].Amount == "-1.00", "ready draft");
        JsonElement ReviewData(Guid account, string merchant, string? personalAmount = null, bool includePrivateFields = true) =>
            JsonSerializer.SerializeToElement(new {
                accountId = account.ToString(), merchant, note = "Review note", activityId = includePrivateFields ? "private-activity" : "", occurredOn = "2026-12-22",
                receiptCurrency = "EUR", reviewedTotal = "9", visibility = account == f.PrivateAccountId ? "Private" : "Household",
                items = new[] { new { key = "line-one", description = "Corrected bread", categoryId = "category", amount = "9",
                    personalAmount, discountAmount = "-1", receiptDiscountIndices = new[] { 0 } } },
                selectedLabelIds = includePrivateFields ? new[] { f.PrivateLabelId.ToString() } : Array.Empty<string>(),
                checkedItems = new Dictionary<string, string> { ["line-one"] = "checked-signature" },
                discountTargets = new Dictionary<string, string> { ["0"] = "line-one" },
                discountEligibleItems = new Dictionary<string, string[]> { ["0"] = new[] { "line-one" } }
            });
        var reviewData = ReviewData(f.HouseholdAccountId, "Reviewed shop");
        ReceiptReviewState sharedReview;
        ReceiptReviewState memberReview;
        ReceiptReviewState firstReview;
        var ownerToken = Guid.NewGuid();
        var memberToken = Guid.NewGuid();
        using (var scope = provider.CreateScope())
        {
            var handler = Handler(scope.ServiceProvider);
            await Reject<BusinessRuleException>(() => handler.SaveReviewAsync(f.HouseholdId, ready.Id,
                new(result.Version, null, JsonSerializer.SerializeToElement(new { items = "invalid" })), default));
            firstReview = await handler.SaveReviewAsync(f.HouseholdId, ready.Id, new(result.Version, null, reviewData), default);
            Check((await handler.GetReviewAsync(f.HouseholdId, ready.Id, default)).Data is not null, "review survives another request");
            Check((await handler.SaveReviewAsync(f.HouseholdId, ready.Id, new(result.Version, null, reviewData), default)).Version == firstReview.Version, "retry of acknowledged state is idempotent");
            result = await handler.SetSharingAsync(f.HouseholdId, ready.Id, new(result.Version, true), default);
            Check(result.SharedForReview && result.CanManage, "uploader explicitly shares receipt");
            async Task<ReceiptReviewPresence> Acquire(Guid token)
            {
                using var session = provider.CreateScope();
                return await Handler(session.ServiceProvider).ChangeReviewPresenceAsync(f.HouseholdId, ready.Id, token, "acquire", default);
            }
            var otherTab = Guid.NewGuid();
            var acquired = await Task.WhenAll(Acquire(ownerToken), Acquire(otherTab));
            Check(acquired.Count(x => x.CanEdit) == 1, "concurrent sessions acquire exactly one lease");
            if (acquired[1].CanEdit) ownerToken = otherTab;
            sharedReview = await handler.GetReviewAsync(f.HouseholdId, ready.Id, default);
            var saved = (JsonElement)sharedReview.Data!;
            Check(saved.GetProperty("accountId").GetString() == f.HouseholdAccountId.ToString(), "sharing retains the selected household account");
            Check(saved.GetProperty("activityId").GetString() == "" && saved.GetProperty("selectedLabelIds").GetArrayLength() == 0,
                "sharing strips private associations");
            foreach (var key in new[] { "merchant", "note", "occurredOn", "receiptCurrency", "reviewedTotal", "items", "checkedItems", "discountTargets", "discountEligibleItems" })
                Check(saved.GetProperty(key).ToString() == reviewData.GetProperty(key).ToString(), $"sharing retains review field {key}");
        }
        user.UserId = f.MemberUserId;
        using (var scope = provider.CreateScope())
        {
            var handler = Handler(scope.ServiceProvider);
            Check((await handler.GetAsync(f.HouseholdId, ready.Id, default)).CanManage == false, "member can see shared receipt");
            var resumed = await handler.GetReviewAsync(f.HouseholdId, ready.Id, default);
            Check(resumed.Version == sharedReview.Version && resumed.UpdatedAt == sharedReview.UpdatedAt
                && ((JsonElement)resumed.Data!).GetRawText() == ((JsonElement)sharedReview.Data!).GetRawText(),
                "second member resumes the exact same persisted review revision and data");
            await Reject<NotFoundException>(() => handler.DiscardAsync(f.HouseholdId, ready.Id, result.Version, default));
            var sharedRevision = (await handler.GetReviewAsync(f.HouseholdId, ready.Id, default)).Version;
            var blocked = await handler.ChangeReviewPresenceAsync(f.HouseholdId, ready.Id, memberToken, "acquire", default);
            Check(!blocked.CanEdit && blocked.ReviewerMemberId == f.OwnerMemberId, "second member is read-only");
            await Reject<ConflictException>(() => handler.SaveReviewAsync(f.HouseholdId, ready.Id,
                new(result.Version, sharedRevision, reviewData), default, memberToken));
            await Reject<ConflictException>(() => handler.SaveReviewAsync(f.HouseholdId, ready.Id,
                new(result.Version, sharedRevision, reviewData), default, ownerToken));
            Check((await handler.ChangeReviewPresenceAsync(f.HouseholdId, ready.Id, memberToken, "request", default)).RequestedByMemberId == f.MemberId,
                "takeover request is visible to current reviewer");
            user.UserId = f.OwnerUserId;
            Check((await handler.ReviewPresenceAsync(f.HouseholdId, ready.Id, ownerToken, default)).RequestedByMemberId == f.MemberId,
                "owner receives takeover request");
            var handedOver = await handler.ChangeReviewPresenceAsync(f.HouseholdId, ready.Id, ownerToken, "handover", default);
            Check(!handedOver.CanEdit && handedOver.ReservedForMemberId == f.MemberId, "owner reserves handover for requester");
            Check(!(await handler.ChangeReviewPresenceAsync(f.HouseholdId, ready.Id, Guid.NewGuid(), "acquire", default)).CanEdit,
                "old reviewer cannot steal reserved handover");
            user.UserId = f.MemberUserId;
            Check((await handler.ChangeReviewPresenceAsync(f.HouseholdId, ready.Id, memberToken, "acquire", default)).CanEdit,
                "second member acquires after release");
            await Reject<ConflictException>(() => handler.SaveReviewAsync(f.HouseholdId, ready.Id,
                new(result.Version, firstReview.Version, ReviewData(f.HouseholdAccountId, "Stale correction", includePrivateFields: false)), default, memberToken));
            memberReview = await handler.SaveReviewAsync(f.HouseholdId, ready.Id, new(result.Version, sharedRevision,
                ReviewData(f.HouseholdAccountId, "Continued by member", includePrivateFields: false)), default, memberToken);
        }
        user.UserId = f.OwnerUserId;
        using (var scope = provider.CreateScope())
        {
            var handler = Handler(scope.ServiceProvider);
            var resumed = await handler.GetReviewAsync(f.HouseholdId, ready.Id, default);
            Check(resumed.Version == memberReview.Version
                && ((JsonElement)resumed.Data!).GetRawText() == ((JsonElement)memberReview.Data!).GetRawText(),
                "uploader resumes the second member's saved corrections");
            // A disconnected reviewer cannot keep the lease forever.
            clock.Advance(TimeSpan.FromSeconds(91));
            Check((await handler.ChangeReviewPresenceAsync(f.HouseholdId, ready.Id, ownerToken, "acquire", default)).CanEdit,
                "expired lease can be acquired by another member");
            user.UserId = f.MemberUserId;
            await Reject<ConflictException>(() => handler.SaveReviewAsync(f.HouseholdId, ready.Id,
                new(result.Version, resumed.Version, reviewData), default, memberToken));
            user.UserId = f.OwnerUserId;
            clock.Advance(TimeSpan.FromSeconds(-91));
            result = await handler.SetSharingAsync(f.HouseholdId, ready.Id, new(result.Version, false), default);
            _ = await handler.SaveReviewAsync(f.HouseholdId, ready.Id,
                new(result.Version, resumed.Version, ReviewData(f.PrivateAccountId, "Private account review", "2")), default);
            result = await handler.SetSharingAsync(f.HouseholdId, ready.Id, new(result.Version, true), default);
            var sanitized = (JsonElement)(await handler.GetReviewAsync(f.HouseholdId, ready.Id, default)).Data!;
            Check(sanitized.GetProperty("accountId").GetString() == "" && sanitized.GetProperty("visibility").GetString() == "Household"
                && sanitized.GetProperty("items")[0].GetProperty("personalAmount").ValueKind == JsonValueKind.Null,
                "private account and personal money are never shared");
            Check(sanitized.GetProperty("checkedItems").GetProperty("line-one").GetString() == "checked-signature"
                && sanitized.GetProperty("discountTargets").GetProperty("0").GetString() == "line-one",
                "privacy sanitization preserves receipt progress");
            result = await handler.SetSharingAsync(f.HouseholdId, ready.Id, new(result.Version, false), default);
        }
        user.UserId = f.MemberUserId;
        await Reject<NotFoundException>(() => Get(ready.Id));
        using (var scope = provider.CreateScope())
            await Reject<NotFoundException>(() => Handler(scope.ServiceProvider).GetReviewAsync(f.HouseholdId, ready.Id, default));
        user.UserId = f.OwnerUserId;
        using (var scope = provider.CreateScope()) Check((await Handler(scope.ServiceProvider).ImageAsync(f.HouseholdId, ready.Id, default)).Length > 0, "authorized image");
        await Reject<ConflictException>(() => Discard(ready));
        await Discard(result);
        Check(await Usage() == initialUsage + 1, "discarding a successful result does not refund its scan");
        Check((await Get(ready.Id)).Draft == null, "discard clears draft");
        using (var scope = provider.CreateScope()) await Reject<NotFoundException>(() => Handler(scope.ServiceProvider).ImageAsync(f.HouseholdId, ready.Id, default));
        var inflight = await Upload(Guid.NewGuid());
        var lease = (await Claim(now))!;
        await Discard(await Get(inflight.Id));
        Check(await Usage() == initialUsage + 1, "discarding in-flight work releases capacity without charging a successful scan");
        Check(!await Finish(lease, now, false), "discard fences provider completion");
        extract.Fail = true;
        var invalid = await Upload(Guid.NewGuid());
        using (var scope = provider.CreateScope()) await Processor(scope.ServiceProvider).ProcessNextAsync(default);
        Check((await Get(invalid.Id)).Status == "Failed" && (await Get(invalid.Id)).Attempts == 1, "permanent provider error");
        Check(await Usage() == initialUsage + 1, "permanent extraction failure is not charged");
        await Discard(await Get(invalid.Id));
        Check(await Usage() == initialUsage + 1, "discarding a failed scan cannot restore its charge");
        extract.Fail = false;
        options.DailyUploadLimit = 1;
        await Reject<BusinessRuleException>(() => Upload(Guid.NewGuid()));
        Check((await Upload(op)).Id == first.Id, "retry bypasses admission quota");
        options.Enabled = false;
        await Reject<BusinessRuleException>(() => Upload(Guid.NewGuid()));
        using (var scope = provider.CreateScope()) Check(!await Processor(scope.ServiceProvider).ProcessNextAsync(default), "disabled worker");
        options.Enabled = true; options.DailyUploadLimit = 20;

        // Discard while the object write is still in flight. No cleanup completion
        // may be recorded until the durable upload settling interval has elapsed.
        store.PutStarted = new(TaskCreationOptions.RunContinuationsAsynchronously);
        store.PutRelease = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var delayedOperation = Guid.NewGuid();
        var pendingUpload = Upload(delayedOperation);
        await store.PutStarted.Task.WaitAsync(TimeSpan.FromSeconds(10));
        ReceiptScan delayed;
        using (var scope = provider.CreateScope())
            delayed = (await scope.ServiceProvider.GetRequiredService<IReceiptRepository>()
                .FindOperationAsync(f.HouseholdId, f.OwnerMemberId, delayedOperation, default))!;
        await Discard(await Get(delayed.Id));
        using (var scope = provider.CreateScope())
        {
            await Processor(scope.ServiceProvider).CleanupAsync(default);
            var row = await scope.ServiceProvider.GetRequiredService<AverioDbContext>().Set<ReceiptScan>().AsNoTracking().SingleAsync(x => x.Id == delayed.Id);
            Check(row.DocumentDeletedAt == null, "discard must not finalize deletion during upload");
        }
        store.PutRelease.SetResult();
        await Reject<ConflictException>(() => pendingUpload);
        store.PutStarted = null; store.PutRelease = null;
        Check(store.Files.ContainsKey(delayed.ObjectKey), "late upload completed after discard");
        clock.Advance(TimeSpan.FromMinutes(5));
        using (var scope = provider.CreateScope())
            await Processor(scope.ServiceProvider).CleanupAsync(default);
        Check(!store.Files.ContainsKey(delayed.ObjectKey), "late object is eventually deleted");

        // Simulate an API crash after the storage write: no QueueAsync or handler
        // completion/finally runs. Cleanup must recover using persisted state only.
        var normalized = await new ReceiptImageNormalizer().NormalizeAsync(new MemoryStream(image), default);
        var uploadHash = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(normalized));
        var abandoned = ReceiptScan.Create(f.HouseholdId, f.OwnerMemberId, Guid.NewGuid(), uploadHash, normalized.Length, clock.GetUtcNow());
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            db.Add(abandoned); await db.SaveChangesAsync();
        }
        await store.PutAsync(abandoned.ObjectKey, image, default);
        Check((await Get(abandoned.Id)).Status == "Uploading", "live uploads have time to finish");
        var beforeInterrupted = await Usage();
        clock.Advance(ReceiptOptions.UploadSettlementWindow);
        var interrupted = await Get(abandoned.Id);
        Check(interrupted.Status == "Failed" && interrupted.FailureCode == "upload_interrupted" && !interrupted.ImageAvailable,
            "crashed uploads become actionable before nightly physical cleanup");
        Check(await Usage() == beforeInterrupted - 1, "interrupted uploads release capacity before nightly cleanup");
        using (var scope = provider.CreateScope())
        {
            var repository = scope.ServiceProvider.GetRequiredService<IReceiptRepository>();
            Check(!await repository.QueueAsync(abandoned.Id, clock.GetUtcNow(), default), "interrupted uploads cannot be queued");
            var inbox = await Handler(scope.ServiceProvider).ListAsync(f.HouseholdId, 0, default);
            Check(inbox.Single(scan => scan.Id == abandoned.Id).FailureCode == "upload_interrupted", "inbox stops polling the interrupted upload");
        }
        var beforeReplay = store.Puts;
        var replay = await Upload(abandoned.OperationId);
        Check(replay.Id == abandoned.Id && replay.FailureCode == "upload_interrupted" && store.Puts == beforeReplay,
            "retrying the same interrupted upload returns recovery guidance without another quota charge");
        Check(store.Files.ContainsKey(abandoned.ObjectKey), "interrupted status leaves physical deletion to cleanup");
        using (var scope = provider.CreateScope())
            await Processor(scope.ServiceProvider).CleanupAsync(default);
        Check(!store.Files.ContainsKey(abandoned.ObjectKey), "crashed upload is durably cleaned");
        Check(await Usage() == beforeInterrupted - 1, "physical cleanup does not recharge interrupted uploads");

        // A permanently failing object must not block another deletion or an
        // extraction. Retry scheduling also keeps it out of the next poll.
        var poisoned = await Upload(Guid.NewGuid());
        var healthy = await Upload(Guid.NewGuid());
        await Discard(await Get(poisoned.Id));
        await Discard(await Get(healthy.Id));
        string poisonKey, healthyKey;
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            poisonKey = (await db.Set<ReceiptScan>().AsNoTracking().SingleAsync(x => x.Id == poisoned.Id)).ObjectKey;
            healthyKey = (await db.Set<ReceiptScan>().AsNoTracking().SingleAsync(x => x.Id == healthy.Id)).ObjectKey;
        }
        clock.Advance(TimeSpan.FromMinutes(5));
        store.FailDelete = poisonKey;
        var next = await Upload(Guid.NewGuid());
        extract.Date = "10/11/26";
        using (var scope = provider.CreateScope())
        {
            Check(await Processor(scope.ServiceProvider).CleanupAsync(default) == 1, "one deletion failure isolated");
            Check(await Processor(scope.ServiceProvider).ProcessNextAsync(default), "extraction continues after deletion failure");
        }
        Check(!store.Files.ContainsKey(healthyKey) && store.Files.ContainsKey(poisonKey), "healthy object deleted despite poison");
        Check((await Get(next.Id)).Draft!.Warnings.Contains("date_uncertain"), "persisted draft retains date uncertainty");
        extract.Date = "2026-09-21";
        using (var scope = provider.CreateScope())
            Check(!(await scope.ServiceProvider.GetRequiredService<IReceiptRepository>().CleanupCandidatesAsync(clock.GetUtcNow(), default))
                .Any(x => x.Id == poisoned.Id), "failed deletion waits for retry");
        // This unattempted row is newer than the poisoned row. Once both are due,
        // next-attempt ordering must put unattempted work before a previous failure.
        var unattempted = ReceiptScan.Create(f.HouseholdId, f.OwnerMemberId, Guid.NewGuid(), new string('c', 64), 1, clock.GetUtcNow().AddMinutes(-4));
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            db.Add(unattempted); await db.SaveChangesAsync();
        }
        await Discard(await Get(unattempted.Id));
        store.FailDelete = null;
        clock.Advance(TimeSpan.FromMinutes(1));
        using (var scope = provider.CreateScope())
        {
            var candidates = await scope.ServiceProvider.GetRequiredService<IReceiptRepository>().CleanupCandidatesAsync(clock.GetUtcNow(), default);
            Check(candidates.First().Id == unattempted.Id, "unattempted deletion precedes poisoned retry even after retry becomes due");
        }
        // Atomic reservations fence competing cleanup workers.
        async Task<bool> ReserveCleanup()
        {
            using var scope = provider.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<IReceiptRepository>().ExpireAsync(poisoned.Id, clock.GetUtcNow(), default);
        }
        Check((await Task.WhenAll(ReserveCleanup(), ReserveCleanup())).Count(x => x) == 1, "one cleanup claimant");
        clock.Advance(TimeSpan.FromMinutes(2));
        using (var scope = provider.CreateScope())
            await Processor(scope.ServiceProvider).CleanupAsync(default);
        Check(!store.Files.ContainsKey(poisonKey), "failed deletion eventually retries");

        user.UserId = f.MemberUserId;
        var departed = await Upload(Guid.NewGuid());
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            try
            {
                await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE household_members SET left_at_utc = {now} WHERE id = {f.MemberId}");
                await Reject<NotFoundException>(() => Get(departed.Id));
                Check(await Claim(clock.GetUtcNow()) == null, "departed jobs not claimed");
                await Processor(scope.ServiceProvider).CleanupAsync(default);
            }
            finally { await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE household_members SET left_at_utc = NULL WHERE id = {f.MemberId}"); user.UserId = f.OwnerUserId; }
        }
        clock.Advance(TimeSpan.FromDays(8));
        using (var scope = provider.CreateScope())
        {
            await Processor(scope.ServiceProvider).CleanupAsync(default);
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            Check(store.Files.Count == 0, "expiry deletes documents");
            Check(await db.Transactions.CountAsync() == before, "no ledger writes");
            await Reject<Npgsql.PostgresException>(() => db.Database.ExecuteSqlInterpolatedAsync($"UPDATE receipt_scans SET attempts = 4 WHERE id = {first.Id}"));
            await Reject<Npgsql.PostgresException>(() => db.Database.ExecuteSqlInterpolatedAsync($"UPDATE receipt_scans SET household_member_id = {Guid.NewGuid()} WHERE id = {first.Id}"));
        }
        Console.WriteLine("PASS receipt privacy, idempotency, leases, retries, discard, expiry and ledger isolation");
    }
    private static void Check(bool ok, string label) { if (!ok) throw new Exception(label); }
    private static async Task Reject<T>(Func<Task> action) where T : Exception
    { try { await action(); } catch (T) { return; } throw new Exception($"Expected {typeof(T).Name}"); }
    private sealed class ProcessingSignal : IReceiptProcessingSignal
    {
        private int count;
        public int Count => Volatile.Read(ref count);
        public void Notify() => Interlocked.Increment(ref count);
    }

    private sealed class Documents : IReceiptDocumentStore
    {
        public readonly ConcurrentDictionary<string, byte[]> Files = new(); public int Puts;
        public TaskCompletionSource? PutStarted, PutRelease;
        public string? FailDelete;
        public async Task PutAsync(string key, byte[] bytes, CancellationToken ct)
        {
            PutStarted?.TrySetResult();
            if (PutRelease is not null) await PutRelease.Task.WaitAsync(ct);
            Files[key] = bytes; Interlocked.Increment(ref Puts);
        }
        public Task<byte[]> GetAsync(string key, CancellationToken ct) => Task.FromResult(Files[key]);
        public Task DeleteAsync(string key, CancellationToken ct)
        {
            if (key == FailDelete) throw new IOException("Injected deletion failure");
            Files.TryRemove(key, out _); return Task.CompletedTask;
        }
    }
    private sealed class Extractor : IReceiptExtractor
    {
        public bool Fail;
        public string Date = "2026-09-21";
        public Task<ReceiptDraft> ExtractAsync(byte[] bytes, CancellationToken ct)
            => Fail ? throw new ReceiptExtractionException("invalid_extraction", false)
                : Task.FromResult(new ReceiptDraft("Shop", Date, "EUR", "9", [new("Food", "10", "Item"), new("Discount", "-1", "Discount")], []));
    }
}
