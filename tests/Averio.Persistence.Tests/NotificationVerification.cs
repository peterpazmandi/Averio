using Averio.Application.Notifications;
using Averio.Application.Transactions.Common;
using Averio.Application.Transactions.CreateTransaction;
using Averio.Application.Transactions.UpdateTransaction;
using Averio.Application.Transfers;
using Averio.Domain.Accounts;
using Averio.Domain.Common;
using Averio.Domain.Categories;
using Averio.Domain.Recurring;
using Averio.Domain.Transactions;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

internal static class NotificationVerification
{
    public static async Task RunAsync(IServiceProvider provider, MutableCurrentUser user, Fixture f, MutableTimeProvider clock)
    {
        var ct = CancellationToken.None;
        var signals = provider.GetRequiredService<RecordingNotificationChangePublisher>();
        signals.Recipients.Clear();
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        user.UserId = f.OwnerUserId;
        int countBefore;
        await using (var scope = provider.CreateAsyncScope())
            countBefore = await scope.ServiceProvider.GetRequiredService<INotificationInbox>()
                .UnreadCountAsync(f.OwnerUserId, f.HouseholdId, ct);

        Guid ruleId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            var category = await db.Categories.FirstAsync(c => c.IsBase && c.Kind == CategoryKind.Expense, ct);
            var rule = RecurringRule.Create(f.HouseholdId, f.OwnerMemberId, f.HouseholdAccountId, category.Id,
                "Private reminder verification", 10m, TransactionKind.Expense, TransactionVisibility.Household,
                RecurringFrequency.Monthly, today, null, false, clock.GetUtcNow());
            db.Add(rule);
            await db.SaveChangesAsync(ct);
            ruleId = rule.Id;
        }

        user.UserId = f.OwnerUserId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var inbox = scope.ServiceProvider.GetRequiredService<INotificationInbox>();
            if (await inbox.UnreadCountAsync(f.OwnerUserId, f.HouseholdId, ct) != countBefore)
                throw new Exception("Bell count reconciled a newly due rule instead of reading existing entries.");
            var first = (await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct))
                .Single(n => n.TargetId == ruleId && n.Type == "RecurringConfirmationDue");
            if (signals.Recipients.Count(id => id == f.OwnerUserId) != 1)
                throw new Exception("A newly due reminder did not emit exactly one owner-only refresh.");
            if (await inbox.UnreadCountAsync(f.OwnerUserId, f.HouseholdId, ct)
                != (await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct)).Count(n => n.ReadAt == null))
                throw new Exception("Bell count disagreed with authorized unread entries.");
            var second = await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct);
            if (second.Count(n => n.TargetId == ruleId) != 1) throw new Exception("Reminder reconciliation duplicated an occurrence.");
            if (signals.Recipients.Count(id => id == f.OwnerUserId) != 1)
                throw new Exception("Unchanged reconciliation emitted another refresh.");
            if (!await inbox.MarkReadAsync(f.OwnerUserId, first.Id, ct)) throw new Exception("Owner could not read reminder.");
            if (signals.Recipients.Count(id => id == f.OwnerUserId) != 2)
                throw new Exception("Reading a reminder did not refresh the owner's other tabs.");
            if ((await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct)).Single(n => n.Id == first.Id).ReadAt is null)
                throw new Exception("Read state did not persist.");
            if (!await inbox.DismissAsync(f.OwnerUserId, first.Id, ct) ||
                (await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct)).Any(n => n.Id == first.Id))
                throw new Exception("Dismissed reminder returned after reconciliation.");
        }

        // Completing an occurrence closes the old action, even when it was dismissed.
        await using (var scope = provider.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            (await db.Set<RecurringRule>().SingleAsync(r => r.Id == ruleId, ct)).Advance(clock.GetUtcNow());
            await db.SaveChangesAsync(ct);
            var inbox = scope.ServiceProvider.GetRequiredService<INotificationInbox>();
            if ((await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct)).Any(n => n.TargetId == ruleId))
                throw new Exception("Completed occurrence still has an actionable notification.");
            if (!await db.UserNotifications.AnyAsync(n => n.TargetId == ruleId && n.ResolvedAt != null, ct))
                throw new Exception("Completed reminder was not resolved.");
            (await db.Set<RecurringRule>().SingleAsync(r => r.Id == ruleId, ct)).Block(clock.GetUtcNow());
            await db.SaveChangesAsync(ct);
            var blocked = (await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct))
                .Single(n => n.TargetId == ruleId && n.Type == "RecurringNeedsReview");
            var countWithBlocked = await inbox.UnreadCountAsync(f.OwnerUserId, f.HouseholdId, ct);
            var rule = await db.Set<RecurringRule>().SingleAsync(r => r.Id == ruleId, ct);
            rule.Update(rule.CategoryId, rule.Name, rule.Amount, rule.Visibility, rule.EndsOn,
                rule.Automatic, true, false, clock.GetUtcNow());
            await db.SaveChangesAsync(ct);
            if (await inbox.UnreadCountAsync(f.OwnerUserId, f.HouseholdId, ct) != countWithBlocked - 1)
                throw new Exception("Bell count retained a corrected rule before reconciliation.");
            if ((await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct)).Any(n => n.Id == blocked.Id))
                throw new Exception("Corrected blocked rule still has an actionable notification.");
        }

        if (signals.Recipients.Contains(f.MemberUserId))
            throw new Exception("A private owner reminder signaled another household member.");
        await VerifyClaimVisibility();
        await VerifyHouseholdEvents();
        user.UserId = f.MemberUserId;
        await using (var scope = provider.CreateAsyncScope())
        {
            var inbox = scope.ServiceProvider.GetRequiredService<INotificationInbox>();
            if ((await inbox.ListAsync(f.MemberUserId, f.HouseholdId, false, ct)).Any(n => n.TargetId == ruleId))
                throw new Exception("Another household member received a private schedule reminder.");
            if (await inbox.MarkReadAsync(f.MemberUserId, (await RuleReminderId()).GetValueOrDefault(), ct))
                throw new Exception("Another member changed a private reminder.");
        }
        await VerifyDeparture();
        await VerifyInboxLimit();
        user.UserId = f.OwnerUserId;

        async Task VerifyHouseholdEvents()
        {
            signals.Recipients.Clear();
            user.UserId = f.MemberUserId;
            Guid createdId;
            await using (var scope = provider.CreateAsyncScope())
            {
                createdId = await scope.ServiceProvider.GetRequiredService<CreateTransactionHandler>()
                    .HandleAsync(new CreateTransactionCommand(f.HouseholdId, f.HouseholdAccountId,
                        TransactionKind.Expense, TransactionVisibility.Household, null, null, today,
                        [new TransactionItemInput("Household activity", TestIds.Groceries, 12m)], []), ct);
            }
            if (!signals.Recipients.Contains(f.OwnerUserId) || signals.Recipients.Contains(f.MemberUserId))
                throw new Exception("A household transaction did not signal only the other member.");
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var inbox = scope.ServiceProvider.GetRequiredService<INotificationInbox>();
                var row = await db.UserNotifications.AsNoTracking().SingleAsync(n => n.TargetId == createdId
                    && n.Type == "HouseholdTransactionCreated", ct);
                var preview = await inbox.ActivityPreviewAsync(f.OwnerUserId, row.Id, ct);
                var actorName = await db.Users.Where(u => u.Id == f.MemberUserId)
                    .Select(u => u.DisplayName).SingleOrDefaultAsync(ct);
                if (row.ActorUserId != f.MemberUserId || preview != new ActivityPreview(f.OwnerUserId,
                        "HouseholdTransactionCreated", actorName?.Trim() ?? string.Empty)
                    || await inbox.ActivityPreviewAsync(f.MemberUserId, row.Id, ct) is not null)
                    throw new Exception("Household activity preview did not respect actor or recipient identity.");
                if (row.RecipientUserId != f.OwnerUserId
                    || !await inbox.IsAuthorizedForPushAsync(f.OwnerUserId, row.Id, ct)
                    || await inbox.IsAuthorizedForPushAsync(f.MemberUserId, row.Id, ct)
                    || !await inbox.MarkReadAsync(f.OwnerUserId, row.Id, ct)
                    || await inbox.MarkReadAsync(f.MemberUserId, row.Id, ct))
                    throw new Exception("Household transaction inbox and push recipient authorization failed.");
            }
            signals.Recipients.Clear();
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var transaction = await db.Transactions.Include(t => t.Items).SingleAsync(t => t.Id == createdId, ct);
                await scope.ServiceProvider.GetRequiredService<UpdateTransactionHandler>().HandleAsync(
                    new UpdateTransactionCommand(f.HouseholdId, createdId, f.HouseholdAccountId,
                        TransactionKind.Expense, TransactionVisibility.Household, null, "Updated", today,
                        transaction.Items.OrderBy(i => i.Position)
                            .Select(i => new TransactionItemInput(i.Description, i.CategoryId, i.Amount, ExistingItemId: i.Id)).ToArray(),
                        [], transaction.UpdatedAt), ct);
            }
            if (signals.Recipients.Count(id => id == f.OwnerUserId) != 1)
                throw new Exception("Updating a household transaction did not signal the other member once.");

            var otherAccount = Account.Create(f.HouseholdId, [], "Notification transfer destination",
                AccountType.Savings, AccountScope.Household, AccountVisibility.Household, true,
                CurrencyCode.Eur, 0, today, clock.GetUtcNow());
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                db.Accounts.Add(otherAccount);
                await db.SaveChangesAsync(ct);
            }
            signals.Recipients.Clear();
            Guid transferId;
            await using (var scope = provider.CreateAsyncScope())
            {
                transferId = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                    .CreateAsync(f.HouseholdId, f.HouseholdAccountId, otherAccount.Id,
                        new TransferInput(5, 5, today, null), ct);
            }
            if (signals.Recipients.Count(id => id == f.OwnerUserId) != 1)
                throw new Exception("A shared transfer did not signal the other member.");
            await using (var scope = provider.CreateAsyncScope())
            {
                var transfer = scope.ServiceProvider.GetRequiredService<TransferHandler>();
                var detail = await transfer.GetAsync(f.HouseholdId, transferId, ct);
                await transfer.UpdateAsync(f.HouseholdId, transferId,
                    new TransferInput(6, 6, today, null), detail.UpdatedAt, ct);
            }
            if (signals.Recipients.Count(id => id == f.OwnerUserId) != 2)
                throw new Exception("A transfer edit did not signal the other member.");
            user.UserId = f.OwnerUserId;
            signals.Recipients.Clear();
            await using (var scope = provider.CreateAsyncScope())
            {
                transferId = await scope.ServiceProvider.GetRequiredService<TransferHandler>()
                    .CreateAsync(f.HouseholdId, f.HouseholdAccountId, f.PrivateAccountId,
                        new TransferInput(7, 7, today, null), ct);
            }
            if (signals.Recipients.Count(id => id == f.MemberUserId) != 1 || signals.Recipients.Contains(f.OwnerUserId))
                throw new Exception("The visible shared transfer leg did not notify only the other member.");
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var inbox = scope.ServiceProvider.GetRequiredService<INotificationInbox>();
                var row = await db.UserNotifications.AsNoTracking().SingleAsync(n => n.TargetId == transferId
                    && n.Type == "HouseholdTransferCreated", ct);
                if (row.RecipientUserId != f.MemberUserId
                    || !await inbox.IsAuthorizedForPushAsync(f.MemberUserId, row.Id, ct)
                    || await inbox.IsAuthorizedForPushAsync(f.OwnerUserId, row.Id, ct)
                    || !await inbox.MarkReadAsync(f.MemberUserId, row.Id, ct))
                    throw new Exception("The visible shared transfer leg was not authorized in the inbox or push.");
            }
            signals.Recipients.Clear();
            Guid privateTransactionId;
            await using (var scope = provider.CreateAsyncScope())
            {
                privateTransactionId = await scope.ServiceProvider.GetRequiredService<CreateTransactionHandler>()
                    .HandleAsync(new CreateTransactionCommand(f.HouseholdId, f.PrivateAccountId,
                        TransactionKind.Expense, TransactionVisibility.Private, null, null, today,
                        [new TransactionItemInput("Private activity", TestIds.Groceries, 3m)], []), ct);
            }
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                if (signals.Recipients.Count != 0 || await db.UserNotifications.AnyAsync(n => n.TargetId == privateTransactionId, ct))
                    throw new Exception("A private transaction leaked to household notifications.");
            }
        }

        async Task VerifyClaimVisibility()
        {
            user.UserId = f.OwnerUserId;
            Guid destinationId;
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var destination = Account.Create(f.HouseholdId, [f.OwnerMemberId],
                    "Notification visibility destination", AccountType.Checking, AccountScope.Personal,
                    AccountVisibility.Private, false, CurrencyCode.Eur, 0, today, clock.GetUtcNow());
                db.Accounts.Add(destination);
                await db.SaveChangesAsync(ct);
                destinationId = destination.Id;
            }
            var settings = RecurringReimbursementRule.Create("Notification visibility",
                ReimbursementCalculation.Fixed, 10, null, destinationId, 7, 0);
            Guid transactionId;
            await using (var scope = provider.CreateAsyncScope())
                transactionId = await scope.ServiceProvider.GetRequiredService<CreateTransactionHandler>()
                    .HandleAsync(new CreateTransactionCommand(f.HouseholdId, f.HouseholdAccountId,
                        TransactionKind.Expense, TransactionVisibility.Household, "Notification visibility expense",
                        null, today, [new TransactionItemInput("Expense", TestIds.Groceries, 20)], [],
                        Reimbursement: settings), ct);
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var claimId = await db.Set<ReimbursementClaim>().Where(c => c.TransactionId == transactionId)
                    .Select(c => c.Id).SingleAsync(ct);
                var inbox = scope.ServiceProvider.GetRequiredService<INotificationInbox>();
                if (!(await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct)).Any(n => n.TargetId == claimId))
                    throw new Exception("Visible reimbursement reminder was not created.");
                var countWithClaim = await inbox.UnreadCountAsync(f.OwnerUserId, f.HouseholdId, ct);
                var destination = await db.Accounts.Include(a => a.Owners).SingleAsync(a => a.Id == destinationId, ct);
                destination.Update(destination.Name, destination.Type, [f.MemberId],
                    AccountVisibility.Private, false, clock.GetUtcNow());
                await db.SaveChangesAsync(ct);
                if (await inbox.UnreadCountAsync(f.OwnerUserId, f.HouseholdId, ct) != countWithClaim - 1)
                    throw new Exception("Bell count exposed an inaccessible claim before reconciliation.");
                if ((await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct)).Any(n => n.TargetId == claimId)
                    || await db.UserNotifications.AnyAsync(n => n.TargetId == claimId && n.ResolvedAt == null, ct))
                    throw new Exception("Inaccessible claim notification survived a visibility change.");
                destination.Update(destination.Name, destination.Type, [f.OwnerMemberId],
                    AccountVisibility.Private, false, clock.GetUtcNow());
                await db.SaveChangesAsync(ct);
            }
        }

        async Task VerifyDeparture()
        {
            // Previous persistence tests can leave more than an inbox page of activity
            // at the frozen clock time. Give this reminder a later timestamp so its
            // inclusion does not depend on random GUID ordering within that page.
            clock.Advance(TimeSpan.FromSeconds(1));
            Guid memberRuleId;
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var category = await db.Categories.FirstAsync(c => c.IsBase && c.Kind == CategoryKind.Expense, ct);
                var rule = RecurringRule.Create(f.HouseholdId, f.MemberId, f.HouseholdAccountId, category.Id,
                    "Departure reminder verification", 10m, TransactionKind.Expense,
                    TransactionVisibility.Household, RecurringFrequency.Monthly, today, null, false, clock.GetUtcNow());
                db.Add(rule);
                await db.SaveChangesAsync(ct);
                memberRuleId = rule.Id;
            }
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var inbox = scope.ServiceProvider.GetRequiredService<INotificationInbox>();
                var reminder = (await inbox.ListAsync(f.MemberUserId, f.HouseholdId, false, ct))
                    .Single(n => n.TargetId == memberRuleId);
                var member = await db.HouseholdMembers.SingleAsync(m => m.Id == f.MemberId, ct);
                member.Leave(clock.GetUtcNow());
                await db.SaveChangesAsync(ct);
                // Nightly maintenance must resolve a departed user's entry even if
                // that user never opens the inbox again.
                await inbox.ReconcileAllAsync(ct);
                if (!await db.UserNotifications.AnyAsync(n => n.Id == reminder.Id && n.ResolvedAt != null, ct))
                    throw new Exception("Nightly maintenance skipped a member who left their last household.");
                if (await inbox.UnreadCountAsync(f.MemberUserId, f.HouseholdId, ct) != 0
                    || (await inbox.ListAsync(f.MemberUserId, f.HouseholdId, false, ct)).Any(n => n.Id == reminder.Id)
                    || await inbox.MarkReadAsync(f.MemberUserId, reminder.Id, ct))
                    throw new Exception("Departed member retained a private notification.");
                if (!await db.UserNotifications.AnyAsync(n => n.Id == reminder.Id && n.ResolvedAt != null, ct))
                    throw new Exception("Departed member's reminder was not resolved.");
                await db.HouseholdMembers.IgnoreQueryFilters().Where(m => m.Id == f.MemberId)
                    .ExecuteUpdateAsync(set => set.SetProperty(m => m.LeftAtUtc, (DateTimeOffset?)null), ct);
            }
        }

        async Task VerifyInboxLimit()
        {
            user.UserId = f.OwnerUserId;
            await using (var scope = provider.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
                var category = await db.Categories.FirstAsync(c => c.IsBase && c.Kind == CategoryKind.Expense, ct);
                var rules = Enumerable.Range(0, 101).Select(index =>
                    RecurringRule.Create(f.HouseholdId, f.OwnerMemberId, f.HouseholdAccountId, category.Id,
                        $"Inbox limit verification {index}", 10m, TransactionKind.Expense,
                        TransactionVisibility.Household, RecurringFrequency.Monthly, today, null, false,
                        clock.GetUtcNow())).ToArray();
                db.AddRange(rules);
                await db.SaveChangesAsync(ct);

                var inbox = scope.ServiceProvider.GetRequiredService<INotificationInbox>();
                var list = await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, true, ct);
                var count = await inbox.UnreadCountAsync(f.OwnerUserId, f.HouseholdId, ct);
                if (list.Count != 100 || count != 100)
                    throw new Exception("Bell count and inbox limit disagreed with the 100-row presentation limit.");

                var ids = rules.Select(r => r.Id).ToArray();
                var entries = await db.UserNotifications.Where(n => n.RecipientUserId == f.OwnerUserId
                        && n.Type == "RecurringConfirmationDue" && ids.Contains(n.TargetId))
                    .OrderByDescending(n => n.CreatedAt).ThenByDescending(n => n.Id).ToArrayAsync(ct);
                if (entries.Length != 101) throw new Exception("Expected one notification per due rule.");
                foreach (var entry in entries.Take(100)) entry.MarkRead(clock.GetUtcNow());
                await db.SaveChangesAsync(ct);
                var olderUnread = entries[^1];
                var mixed = await inbox.ListAsync(f.OwnerUserId, f.HouseholdId, false, ct);
                var remaining = await inbox.UnreadCountAsync(f.OwnerUserId, f.HouseholdId, ct);
                if (remaining < 1 || mixed.Count != 100 || !mixed.Any(n => n.Id == olderUnread.Id && n.ReadAt == null)
                    || mixed.Skip(remaining).Any(n => n.ReadAt == null))
                    throw new Exception($"An older unread reminder was hidden behind 100 newer read entries (count={remaining}, listed={mixed.Count}, present={mixed.Any(n => n.Id == olderUnread.Id)}).");

                await using (var deliveryScope = provider.CreateAsyncScope())
                {
                    var preferences = deliveryScope.ServiceProvider.GetRequiredService<INotificationPreferences>();
                    if ((await preferences.GetAsync(f.OwnerUserId, ct)).EmailEnabled)
                        throw new Exception("Email reminders were enabled without consent.");
                    await deliveryScope.ServiceProvider.GetRequiredService<INotificationEmailDelivery>()
                        .SendDueDigestsAsync(ct);
                    if (await db.UserNotifications.AsNoTracking().AnyAsync(n => n.Id == olderUnread.Id && n.EmailSentAt != null, ct))
                        throw new Exception("Default-off email preferences sent a reminder.");
                    await preferences.UpdateAsync(f.OwnerUserId, new(true, false, true), ct);
                    var delivery = deliveryScope.ServiceProvider.GetRequiredService<INotificationEmailDelivery>();
                    await delivery.SendDueDigestsAsync(ct);
                    if (!await db.UserNotifications.AsNoTracking().AnyAsync(n => n.Id == olderUnread.Id && n.EmailSentAt != null, ct))
                        throw new Exception("Opted-in recurring email digest did not mark the eligible occurrence.");
                    await delivery.SendDueDigestsAsync(ct);
                    var digests = await db.Database.SqlQueryRaw<int>(
                        "SELECT COUNT(*)::integer AS \"Value\" FROM notification_email_digests WHERE recipient_user_id = {0}", f.OwnerUserId).SingleAsync(ct);
                    if (digests != 1) throw new Exception("The same day's email digest was duplicated.");
                    await preferences.UpdateAsync(f.OwnerUserId, new(false, false, true), ct);
                }

                foreach (var rule in await db.Set<RecurringRule>().Where(r => ids.Contains(r.Id)).ToArrayAsync(ct))
                    rule.Update(rule.CategoryId, rule.Name, rule.Amount, rule.Visibility, rule.EndsOn,
                        rule.Automatic, false, true, clock.GetUtcNow());
                await db.SaveChangesAsync(ct);
                await inbox.ReconcileAllAsync(ct);
            }
        }

        async Task<Guid?> RuleReminderId()
        {
            await using var scope = provider.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AverioDbContext>();
            return await db.UserNotifications.Where(n => n.TargetId == ruleId && n.RecipientUserId == f.OwnerUserId
                && n.Type == "RecurringConfirmationDue")
                .Select(n => (Guid?)n.Id).SingleAsync(ct);
        }
    }
}

