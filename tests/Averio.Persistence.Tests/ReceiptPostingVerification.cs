using System.Text.Json;
using Averio.Application.Common.Exceptions;
using Averio.Application.Entitlements;
using Averio.Application.Receipts;
using Averio.Application.Transactions.Common;
using Averio.Application.Transactions.CreateTransaction;
using Averio.Domain.Accounts;
using Averio.Domain.Categories;
using Averio.Domain.Common;
using Averio.Domain.Receipts;
using Averio.Domain.Transactions;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

internal static class ReceiptPostingVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture f, MutableTimeProvider clock)
    {
        user.UserId = f.OwnerUserId;
        var now = clock.GetUtcNow();
        Guid accountId, privateAccountId, category;
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var account = Account.Create(f.HouseholdId, [], "Receipt posting test", AccountType.Checking,
                AccountScope.Household, AccountVisibility.Household, true, CurrencyCode.Eur, 0,
                DateOnly.FromDateTime(now.UtcDateTime), now);
            db.Add(account); await db.SaveChangesAsync(); accountId = account.Id;
            var privateAccount = Account.Create(f.HouseholdId, [f.OwnerMemberId], "Private receipt account", AccountType.Checking,
                AccountScope.Personal, AccountVisibility.Private, false, CurrencyCode.Eur, 0,
                DateOnly.FromDateTime(now.UtcDateTime), now);
            db.Add(privateAccount); await db.SaveChangesAsync(); privateAccountId = privateAccount.Id;
            category = await db.Categories.Where(x => x.IsBase && !x.IsArchived && x.Kind == CategoryKind.Expense).Select(x => x.Id).FirstAsync();
        }
        var command = new CreateTransactionCommand(f.HouseholdId, accountId, TransactionKind.Expense,
            TransactionVisibility.Household, "Reviewed shop", null, DateOnly.FromDateTime(now.UtcDateTime),
            [new TransactionItemInput("Reviewed item", category, 9m)], []);
        async Task<ReceiptScan> Draft(string status = "Ready", bool expired = false, bool retainable = false)
        {
            using var scope = provider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var row = ReceiptScan.Create(f.HouseholdId, f.OwnerMemberId, Guid.NewGuid(), new string('a', 64), 1,
                expired ? now.AddDays(-8) : now, retainable);
            db.Add(row); await db.SaveChangesAsync();
            string? draft = status == "Ready" ? JsonSerializer.Serialize(new ReceiptDraft("Shop", null, "EUR", "9", [new("TS KEFIR 175G", "9", "Item")], [])) : null;
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE receipt_scans SET status = {status}, draft_json = {draft} WHERE id = {row.Id}");
            return row;
        }
        async Task<Guid> Post(ReceiptScan scan, CreateTransactionCommand? request = null, string currency = "EUR", decimal total = 9m, Guid? version = null,
            RememberReceiptCategory[]? rules = null, Guid? editorToken = null, Guid? reviewVersion = null)
        {
            using var scope = provider.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<PostReceiptHandler>().HandleAsync(f.HouseholdId,
                scan.Id, version ?? scan.Version, currency, total, request ?? command, default, rules, editorToken, reviewVersion);
        }
        async Task<string> Fingerprint()
        {
            using var scope = provider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            return JsonSerializer.Serialize(new {
                Transactions = await db.Transactions.CountAsync(),
                Aggregates = await db.TransactionAggregates.AsNoTracking().OrderBy(x => x.AccountId).ThenBy(x => x.DimensionType).ThenBy(x => x.DimensionId).ThenBy(x => x.Period).ThenBy(x => x.PeriodStart).ToListAsync(),
                Entries = await db.PersonalMoneyEntries.CountAsync(),
                Rules = await db.Set<ReceiptCategoryRule>().AsNoTracking().OrderBy(r => r.HouseholdId).ThenBy(r => r.MatchKey).ToListAsync()
            });
        }
        async Task<int> ReadyCount()
        {
            using var scope = provider.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<ReceiptHandler>().CountReadyAsync(f.HouseholdId, default);
        }
        var ownerReadyBefore = await ReadyCount();
        user.UserId = f.MemberUserId;
        var memberReadyBefore = await ReadyCount();
        user.UserId = f.OwnerUserId;
        var ready = await Draft();
        Check(await ReadyCount() == ownerReadyBefore + 1, "owner's Ready receipt was not counted");
        var before = await Fingerprint();
        var privateRevision = Guid.NewGuid();
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE receipt_scans SET review_json = { "{}" }, review_version = {privateRevision}, review_updated_at = {now} WHERE id = {ready.Id}");
        }
        await Reject<ConflictException>(() => Post(ready));
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE receipt_scans SET review_json = NULL, review_version = NULL, review_updated_at = NULL WHERE id = {ready.Id}");
        }
        user.UserId = f.MemberUserId;
        Check(await ReadyCount() == memberReadyBefore, "private receipt leaked into another member's badge");
        await Reject<NotFoundException>(() => Post(ready));
        user.UserId = f.OwnerUserId;
        await Reject<ConflictException>(() => Post(ready, version: Guid.NewGuid()));
        await Reject<BusinessRuleException>(() => Post(ready, total: 10m));
        await Reject<BusinessRuleException>(() => Post(ready, currency: "HUF"));
        await Reject<BusinessRuleException>(() => Post(ready, command with {
            AccountId = privateAccountId, Visibility = TransactionVisibility.Private }));
        await Reject<BusinessRuleException>(() => Post(ready, command with { Kind = TransactionKind.Income }));
        foreach (var status in new[] { "Uploading", "Queued", "Failed", "Discarded" })
        {
            var invalid = await Draft(status);
            await Reject<ConflictException>(() => Post(invalid));
        }
        var expired = await Draft(expired: true);
        await Reject<ConflictException>(() => Post(expired));
        Check(before == await Fingerprint(), "invalid receipt posting changed financial state");
        // This rule fails after transaction and aggregate writes. The outer
        // receipt transaction must roll all of those writes back.
        var badAllocation = command with { ChargePersonalMoney = true,
            Items = [new TransactionItemInput("Item", category, 9m, PersonalMoneyAmount: 1m)] };
        await Reject<BusinessRuleException>(() => Post(ready, badAllocation));
        Check(before == await Fingerprint(), "posting failure did not roll back ledger and aggregates");
        var results = await Task.WhenAll(Post(ready), Post(ready));
        Check(results[0] == results[1], "concurrent confirmation created multiple transactions");
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var row = await db.Set<ReceiptScan>().AsNoTracking().SingleAsync(x => x.Id == ready.Id);
            Check(row.Status == ReceiptScanStatus.Posted && row.PostedTransactionId == results[0] && row.DraftJson == null
                && row.ConfirmationFingerprint is { Length: 64 }, "posted link and confirmation intent not atomic");
            Check(await db.Transactions.CountAsync(x => x.AccountId == accountId) == 1, "posting wrote multiple ledger rows");
            Check(await db.Transactions.Where(x => x.Id == results[0]).Select(x => x.Amount).SingleAsync() == 9m, "posting lost reviewed total");
            await Reject<ConflictException>(() => scope.ServiceProvider.GetRequiredService<ReceiptHandler>()
                .DiscardAsync(f.HouseholdId, ready.Id, row.Version, default));
        }
        var postedState = await Fingerprint();
        await Reject<ConflictException>(() => Post(ready, command with { AccountId = Guid.NewGuid() }));
        await Reject<ConflictException>(() => Post(ready, command with {
            Items = [new TransactionItemInput("Reviewed item", category, 90m)] }, total: 90m));
        await Reject<ConflictException>(() => Post(ready, command with {
            Items = [new TransactionItemInput("One", category, 4m), new TransactionItemInput("Two", category, 5m)] }));
        await Reject<ConflictException>(() => Post(ready, command with {
            Items = [new TransactionItemInput("Reviewed item", category, 9m, PersonalMoneyAmount: 1m)] }));
        await Reject<ConflictException>(() => Post(ready, command with { LabelIds = [Guid.NewGuid()] }));
        await Reject<ConflictException>(() => Post(ready, command with { Visibility = TransactionVisibility.Private }));
        await Reject<ConflictException>(() => Post(ready, command with { OccurredOn = command.OccurredOn.AddDays(1) }));
        await Reject<ConflictException>(() => Post(ready, currency: "HUF"));
        await Reject<ConflictException>(() => Post(ready, version: Guid.NewGuid()));
        Check(await Post(ready, command with { Items = [new TransactionItemInput("Reviewed item", category, 9.0000m)] }, total: 9.000m) == results[0],
            "equivalent decimal formatting must preserve confirmation identity");
        Check(postedState == await Fingerprint(), "changed confirmation altered ledger, aggregates or allowance entries");
        // Editing the posted ledger later must neither change original replay
        // identity nor make the edited metadata look like the original request.
        using (var scope = provider.CreateScope())
            await scope.ServiceProvider.GetRequiredService<AverioDbContext>().Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE transactions SET merchant = {"Edited later"} WHERE id = {results[0]}");
        Check(await Post(ready) == results[0], "ledger metadata edit broke original confirmation replay");
        await Reject<ConflictException>(() => Post(ready, command with { Merchant = "Edited later" }));

        var competing = await Draft();
        async Task<Guid?> Attempt(CreateTransactionCommand request, decimal total)
        {
            try { return await Post(competing, request, total: total); }
            catch (ConflictException) { return null; }
        }
        var competingResults = await Task.WhenAll(Attempt(command, 9m), Attempt(command with {
            Items = [new TransactionItemInput("Different confirmation", category, 90m)] }, 90m));
        Check(competingResults.Count(x => x is not null) == 1, "different concurrent confirmations must have one success and one conflict");
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            Check(await db.Transactions.CountAsync(x => x.AccountId == accountId) == 2, "competing requests posted more than one additional expense");
            var row = await db.Set<ReceiptScan>().AsNoTracking().SingleAsync(x => x.Id == competing.Id);
            Check(row.PostedTransactionId == competingResults.Single(x => x is not null), "competing confirmation link differs from its winner");
        }
        var splitScan = await Draft();
        var splitRequest = command with { Items = [new TransactionItemInput("One", category, 4m), new TransactionItemInput("Two", category, 5m)] };
        var splitId = await Post(splitScan, splitRequest);
        await Reject<ConflictException>(() => Post(splitScan, splitRequest with {
            Items = [new TransactionItemInput("One", category, 5m), new TransactionItemInput("Two", category, 4m)] }));
        await Reject<ConflictException>(() => Post(splitScan, splitRequest with { Items = splitRequest.Items.Reverse().ToArray() }));
        Check(await Post(splitScan, splitRequest) == splitId, "unchanged split confirmation did not replay");

        var allocated = await Draft();
        var withAllocation = command with { Items = [new TransactionItemInput("Personal item", category, 9m, PersonalMoneyAmount: 2m)] };
        var allocatedResults = await Task.WhenAll(Post(allocated, withAllocation), Post(allocated, withAllocation));
        Check(allocatedResults[0] == allocatedResults[1], "allocation confirmation was not idempotent");
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var entries = await db.PersonalMoneyEntries.AsNoTracking().Where(x => x.TransactionId == allocatedResults[0]).ToListAsync();
            Check(entries.Count == 1 && entries[0].Amount == -2m && entries[0].TransactionItemId != null,
                "receipt retry charged Personal Money more than once or lost item attribution");
        }
        await Reject<ConflictException>(() => Post(allocated, withAllocation with {
            Items = [new TransactionItemInput("Personal item", category, 9m, PersonalMoneyAmount: 3m)] }));
        var after = await Fingerprint();
        clock.Advance(TimeSpan.FromDays(8));
        try
        {
            Check(await Post(ready) == results[0], "confirmation replay after expiry lost original transaction");
            using var scope = provider.CreateScope();
            var repo = scope.ServiceProvider.GetRequiredService<IReceiptRepository>();
            Check(await repo.ExpireAsync(ready.Id, clock.GetUtcNow(), default), "posted image cleanup was not reserved");
            await repo.MarkDocumentDeletedAsync(ready.Id, clock.GetUtcNow(), default);
            var row = await repo.GetAsync(f.HouseholdId, f.OwnerMemberId, ready.Id, default);
            Check(row!.Status == ReceiptScanStatus.Posted && row.PostedTransactionId == results[0] && row.DocumentDeletedAt != null
                && row.ConfirmationFingerprint is { Length: 64 }, "cleanup destroyed posting idempotency");
            Check(await Post(ready) == results[0] && after == await Fingerprint(), "replay or cleanup changed financial state");
            await Reject<ConflictException>(() => Post(ready, command with { Note = "Changed after expiry" }));
        }
        finally { clock.Advance(TimeSpan.FromDays(-8)); }
        // Already-posted rows from the preceding schema have no trustworthy
        // original intent. Never reconstruct a fingerprint from mutable history.
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            await Reject<Npgsql.PostgresException>(() => db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE receipt_scans SET confirmation_fingerprint = {"invalid"} WHERE id = {allocated.Id}"));
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE receipt_scans SET confirmation_fingerprint = NULL WHERE id = {allocated.Id}");
        }
        await Reject<ConflictException>(() => Post(allocated, withAllocation));
        Check(after == await Fingerprint(), "legacy or invalid fingerprint retry changed financial state");
        user.UserId = f.MemberUserId;
        await Reject<NotFoundException>(() => Post(ready));
        user.UserId = f.OwnerUserId;
        var ruleScan = await Draft();
        var beforeBadRule = await Fingerprint();
        await Reject<BusinessRuleException>(() => Post(ruleScan, rules: [new(100, 0)]));
        Check(beforeBadRule == await Fingerprint(), "invalid rule did not roll back ledger writes");
        var ruleResults = await Task.WhenAll(Post(ruleScan, rules: [new(0, 0)]), Post(ruleScan, rules: [new(0, 0)]));
        Check(ruleResults[0] == ruleResults[1], "rule confirmation retry posted twice");
        await Reject<ConflictException>(() => Post(ruleScan));
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var saved = await db.Set<ReceiptCategoryRule>().SingleAsync(r => r.HouseholdId == f.HouseholdId);
            Check(saved.MatchKey == ReceiptCategorization.MatchKey("Shop", "TS KEFIR 175G") && saved.CategoryId == category
                && saved.UpdatedByMemberId == f.OwnerMemberId, "rule not atomically saved from source evidence");
            var store = scope.ServiceProvider.GetRequiredService<IReceiptCategoryRuleStore>();
            Check((await store.GetAsync(Guid.NewGuid(), default)).Count == 0, "rules leaked across households");
        }
        var nextScan = await Draft();
        using (var scope = provider.CreateScope())
        {
            var next = await scope.ServiceProvider.GetRequiredService<ReceiptHandler>().GetAsync(f.HouseholdId, nextScan.Id, default);
            Check(next.Draft!.Lines[0].SuggestedCategoryId == category && next.Draft.Lines[0].CategorySuggestionSource == "HouseholdRule",
                "next receipt did not use saved household suggestion");
        }
        // Upsert the same match through a later explicit confirmation; old replay must not reapply rules.
        var later = await Post(nextScan, rules: [new(0, 0)]);
        Check(later != ruleResults[0] && await Post(ruleScan, rules: [new(0, 0)]) == ruleResults[0], "rule retry changed posting identity");
        var retained = await Draft(retainable: true);
        var retainedId = await Post(retained);
        var financialState = await Fingerprint();
        clock.Advance(TimeSpan.FromMinutes(6));
        try
        {
            using var scope = provider.CreateScope();
            var repo = scope.ServiceProvider.GetRequiredService<IReceiptRepository>();
            var handler = scope.ServiceProvider.GetRequiredService<ReceiptHandler>();
            var saved = await handler.GetAsync(f.HouseholdId, retained.Id, default);
            Check(saved.ImageAvailable && saved.ExpiresAt == now.AddDays(365), "Posted image retention was not extended");
            Check(!await repo.ExpireAsync(retained.Id, now.AddDays(8), default), "Temporary cleanup deleted retained image");
            user.UserId = f.MemberUserId;
            await Reject<NotFoundException>(() => handler.DeleteImageAsync(f.HouseholdId, retained.Id, saved.Version, default));
            user.UserId = f.OwnerUserId;
            await Reject<ConflictException>(() => handler.DeleteImageAsync(f.HouseholdId, retained.Id, Guid.NewGuid(), default));
            await handler.DeleteImageAsync(f.HouseholdId, retained.Id, saved.Version, default);
            await handler.DeleteImageAsync(f.HouseholdId, retained.Id, saved.Version, default);
            Check(!(await handler.GetAsync(f.HouseholdId, retained.Id, default)).ImageAvailable, "Deleted image still advertised");
            await Reject<NotFoundException>(() => handler.ImageAsync(f.HouseholdId, retained.Id, default));
            Check(await repo.ExpireAsync(retained.Id, clock.GetUtcNow(), default), "Image deletion was not scheduled");
            await repo.MarkDocumentDeletedAsync(retained.Id, clock.GetUtcNow(), default);
            Check(await Post(retained) == retainedId && financialState == await Fingerprint(), "Photo deletion modified the ledger or broke replay");
        }
        finally { clock.Advance(TimeSpan.FromMinutes(-6)); }
        var sharedScan = await Draft();
        user.UserId = f.MemberUserId;
        var memberReadyBeforeShare = await ReadyCount();
        user.UserId = f.OwnerUserId;
        ReceiptScanResult sharedState;
        using (var scope = provider.CreateScope())
            sharedState = await scope.ServiceProvider.GetRequiredService<ReceiptHandler>()
                .SetSharingAsync(f.HouseholdId, sharedScan.Id, new(sharedScan.Version, true), default);
        user.UserId = f.MemberUserId;
        Check(await ReadyCount() == memberReadyBeforeShare + 1, "shared Ready receipt was not counted for another member");
        var sharedToken = Guid.NewGuid();
        await Reject<ConflictException>(() => Post(sharedScan, version: sharedState.Version));
        using (var scope = provider.CreateScope())
            Check((await scope.ServiceProvider.GetRequiredService<ReceiptHandler>()
                .ChangeReviewPresenceAsync(f.HouseholdId, sharedScan.Id, sharedToken, "acquire", default)).CanEdit, "member acquires posting lease");
        await Reject<ConflictException>(() => Post(sharedScan, command with { Visibility = TransactionVisibility.Private }, version: sharedState.Version, editorToken: sharedToken));
        await Reject<ConflictException>(() => Post(sharedScan, version: sharedState.Version, editorToken: sharedToken, reviewVersion: Guid.NewGuid()));
        var householdPosting = await Post(sharedScan, version: sharedState.Version, editorToken: sharedToken);
        Check(await ReadyCount() == memberReadyBeforeShare, "posted receipt remained in the review count");
        using (var scope = provider.CreateScope())
        {
            var handler = scope.ServiceProvider.GetRequiredService<ReceiptHandler>();
            await Reject<ConflictException>(() => handler.GetReviewAsync(f.HouseholdId, sharedScan.Id, default));
            user.UserId = f.OwnerUserId;
            var posted = await handler.GetAsync(f.HouseholdId, sharedScan.Id, default);
            Check(posted.PostedTransactionId == householdPosting && posted.SharedForReview, "member posted shared receipt once");
            await handler.SetSharingAsync(f.HouseholdId, sharedScan.Id, new(posted.Version, false), default);
        }
        user.UserId = f.MemberUserId;
        using (var scope = provider.CreateScope())
            await Reject<NotFoundException>(() => scope.ServiceProvider.GetRequiredService<ReceiptHandler>().GetAsync(f.HouseholdId, sharedScan.Id, default));
        user.UserId = f.OwnerUserId;
        var premiumScan = await Draft();
        using (var scope = provider.CreateScope())
        {
            var grants = scope.ServiceProvider.GetRequiredService<HouseholdEntitlementOptions>();
            grants.PremiumHouseholds[f.HouseholdId] = clock.GetUtcNow().AddDays(1);
            try
            {
                var privatePosting = await Post(premiumScan, command with {
                    AccountId = privateAccountId, Visibility = TransactionVisibility.Private });
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                Check(await db.Transactions.AnyAsync(x => x.Id == privatePosting && x.AccountId == privateAccountId),
                    "Premium receipt posting did not use the private account");
            }
            finally { grants.PremiumHouseholds.Remove(f.HouseholdId); }
        }
        Console.WriteLine("PASS receipt posting privacy, reconciliation, rollback, concurrency, replay, cleanup and household category rules");
    }
    private static void Check(bool value, string message) { if (!value) throw new Exception(message); }
    private static async Task Reject<T>(Func<Task> action) where T : Exception
    { try { await action(); } catch (T) { return; } throw new Exception($"Expected {typeof(T).Name}"); }
}

