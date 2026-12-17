using Averio.Application.Notifications;
using Averio.Domain.Notifications;
using Averio.Domain.Recurring;
using Averio.Domain.Transactions;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Persistence.Repositories;

public sealed class NotificationInbox(AverioDbContext db, TimeProvider clock, INotificationChangePublisher changes, Averio.Application.Entitlements.IHouseholdEntitlements entitlements, Averio.Application.Billing.BillingOptions billing) : INotificationInbox
{
    private const string MonthlyReview = "MonthlyStatisticsReview";
    private static string? ReviewMonth(DateTimeOffset now, DateTimeOffset? enabled)
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest");
        var local = TimeZoneInfo.ConvertTime(now, zone);
        var month = new DateOnly(local.Year, local.Month, 1);
        return enabled.HasValue && DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(enabled.Value, zone).DateTime) < month
            ? month.AddMonths(-1).ToString("yyyy-MM", System.Globalization.CultureInfo.InvariantCulture) : null;
    }
    private const int PageSize = 100;
    private const string Submission = "ReimbursementSubmissionDue";
    private const string Overdue = "ReimbursementPaymentOverdue";
    private const string Confirmation = "RecurringConfirmationDue";
    private const string Review = "RecurringNeedsReview";
    private const string TransactionCreated = "HouseholdTransactionCreated";
    private const string TransactionUpdated = "HouseholdTransactionUpdated";
    private const string TransferCreated = "HouseholdTransferCreated";
    private const string TransferUpdated = "HouseholdTransferUpdated";
    private static bool IsClaim(string type) => type is Submission or Overdue;
    private static bool IsReminder(string type) => type is Submission or Overdue or Confirmation or Review or MonthlyReview;
    private sealed record Scope(Guid HouseholdId, Guid MemberId,
        HashSet<(string Type, Guid TargetId, string OccurrenceKey)> Current,
        HashSet<Guid> Transactions, HashSet<Guid> Transfers);

    private async Task<List<Scope>> ScopesAsync(Guid userId, IReadOnlyList<UserNotification> candidates, CancellationToken ct)
    {
        if (candidates.Count == 0) return [];
        var memberships = await db.HouseholdMembers.AsNoTracking().Where(m => m.UserId == userId && m.LeftAtUtc == null)
            .Select(m => new { m.HouseholdId, MemberId = m.Id, m.ReviewReminderEnabledAt }).ToArrayAsync(ct);
        var result = new List<Scope>(memberships.Length);
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        foreach (var membership in memberships)
        {
            var relevant = candidates.Where(n => n.HouseholdId == membership.HouseholdId
                && n.HouseholdMemberId == membership.MemberId).ToArray();
            var claimIds = relevant.Where(n => IsClaim(n.Type)).Select(n => n.TargetId).Distinct().ToArray();
            var ruleIds = relevant.Where(n => n.Type is Confirmation or Review).Select(n => n.TargetId).Distinct().ToArray();
            var transactionIds = relevant.Where(n => n.Type is TransactionCreated or TransactionUpdated)
                .Select(n => n.TargetId).Distinct().ToArray();
            var transferIds = relevant.Where(n => n.Type is TransferCreated or TransferUpdated)
                .Select(n => n.TargetId).Distinct().ToArray();
            ReimbursementClaim[] claims = claimIds.Length == 0 ? [] : await ReimbursementRepository.Visible(db, membership.HouseholdId, membership.MemberId)
                .AsNoTracking().Include(c => c.Payments).Where(c => claimIds.Contains(c.Id)
                    && db.Transactions.Any(t => t.Id == c.TransactionId && t.Status == TransactionStatus.Posted
                        && t.Kind == TransactionKind.Expense)).ToArrayAsync(ct);
            RecurringRule[] rules = ruleIds.Length == 0 ? [] : await db.Set<RecurringRule>().AsNoTracking()
                .Where(r => r.HouseholdId == membership.HouseholdId && r.HouseholdMemberId == membership.MemberId
                    && ruleIds.Contains(r.Id) && !r.IsPaused && !r.IsStopped).ToArrayAsync(ct);
            Guid[] visibleTransactions = transactionIds.Length == 0 ? [] : await db.VisibleTransactions(membership.HouseholdId, membership.MemberId)
                .AsNoTracking().Where(t => transactionIds.Contains(t.Id) && t.Visibility == TransactionVisibility.Household
                    && t.Status == TransactionStatus.Posted).Select(t => t.Id).ToArrayAsync(ct);
            var visibleAccounts = db.Accounts.AsNoTracking().Where(a => a.HouseholdId == membership.HouseholdId
                && (a.Visibility == Averio.Domain.Accounts.AccountVisibility.Household
                    || a.Owners.Any(o => o.HouseholdMemberId == membership.MemberId)));
            Guid[] visibleTransfers = transferIds.Length == 0 ? [] : await db.Transfers.AsNoTracking()
                .Where(t => t.HouseholdId == membership.HouseholdId && transferIds.Contains(t.Id)
                    && t.VoidedAt == null && (visibleAccounts.Any(a => a.Id == t.SourceAccountId)
                        || visibleAccounts.Any(a => a.Id == t.DestinationAccountId)))
                .Select(t => t.Id).ToArrayAsync(ct);
            var current = new HashSet<(string Type, Guid TargetId, string OccurrenceKey)>();
            var activationIds = relevant.Where(n => n.Type == "PremiumActivated").Select(n => n.TargetId).ToArray();
            if (activationIds.Length > 0)
            {
                var now = clock.GetUtcNow();
                var liveIds = await db.Set<Averio.Domain.Billing.HouseholdSubscription>().AsNoTracking()
                    .Where(s => s.HouseholdId == membership.HouseholdId && activationIds.Contains(s.Id)
                        && s.Environment == billing.Environment && s.IsCurrent && s.PaidThrough > now && s.Status != Averio.Domain.Billing.SubscriptionStatus.Revoked)
                    .Select(s => s.Id).ToArrayAsync(ct);
                foreach (var id in liveIds) current.Add(("PremiumActivated", id, "activation"));
            }
            foreach (var claim in claims)
            {
                if (claim.Status == ReimbursementStatus.NeedsSubmission
                    && claim.SubmissionReminderOn is DateOnly reminder && reminder <= today)
                    current.Add((Submission, claim.Id, reminder.ToString("yyyy-MM-dd")));
                if (claim.Status is (ReimbursementStatus.Submitted or ReimbursementStatus.PartiallyReceived)
                    && claim.OutstandingAmount > 0 && claim.ExpectedOn is DateOnly expected && expected < today)
                    current.Add((Overdue, claim.Id, expected.ToString("yyyy-MM-dd")));
            }
            foreach (var rule in rules)
            {
                if (rule.IsBlocked)
                    current.Add((Review, rule.Id, rule.Version.ToString("N")));
                else if (!rule.Automatic && rule.NextDueOn is DateOnly next && next <= today)
                    current.Add((Confirmation, rule.Id, next.ToString("yyyy-MM-dd")));
            }
            if ((await entitlements.GetAsync(membership.HouseholdId, ct)).Allows(Averio.Application.Entitlements.HouseholdCapabilities.ReviewReminder) && ReviewMonth(clock.GetUtcNow(), membership.ReviewReminderEnabledAt) is string reviewMonth)
                current.Add((MonthlyReview, membership.MemberId, reviewMonth));
            result.Add(new(membership.HouseholdId, membership.MemberId, current,
                visibleTransactions.ToHashSet(), visibleTransfers.ToHashSet()));
        }
        return result;
    }

    private static bool Allowed(UserNotification n, IReadOnlyList<Scope> scopes) => scopes.Any(s =>
        s.HouseholdId == n.HouseholdId && s.MemberId == n.HouseholdMemberId &&
        (s.Current.Contains((n.Type, n.TargetId, n.OccurrenceKey))
            || (n.Type is TransactionCreated or TransactionUpdated) && s.Transactions.Contains(n.TargetId)
            || (n.Type is TransferCreated or TransferUpdated) && s.Transfers.Contains(n.TargetId)));

    // Opening the inbox and the nightly worker materialize reminders. Bell counts only read
    // existing rows, so polling never takes this lock or scans all claims and rules.
    private async Task ReconcileAsync(Guid userId, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({userId.ToString()}, 0))", ct);
        var now = clock.GetUtcNow();
        var today = DateOnly.FromDateTime(now.UtcDateTime);
        var memberships = await db.HouseholdMembers.AsNoTracking()
            .Where(m => m.UserId == userId && m.LeftAtUtc == null)
            .Select(m => new { m.HouseholdId, MemberId = m.Id, m.ReviewReminderEnabledAt }).ToArrayAsync(ct);
        var due = new List<UserNotification>();
        foreach (var scope in memberships)
        {
            if ((await entitlements.GetAsync(scope.HouseholdId, ct)).Allows(Averio.Application.Entitlements.HouseholdCapabilities.ReviewReminder) && ReviewMonth(now, scope.ReviewReminderEnabledAt) is string reviewMonth)
                due.Add(UserNotification.Create(userId, scope.HouseholdId, scope.MemberId, MonthlyReview, scope.MemberId, reviewMonth, now));
            var claims = await ReimbursementRepository.Visible(db, scope.HouseholdId, scope.MemberId)
                .AsNoTracking().Include(c => c.Payments).Where(c =>
                    (c.Status == ReimbursementStatus.NeedsSubmission && c.SubmissionReminderOn <= today
                     || (c.Status == ReimbursementStatus.Submitted || c.Status == ReimbursementStatus.PartiallyReceived)
                        && c.ExpectedOn < today)
                    && db.Transactions.Any(t => t.Id == c.TransactionId && t.Status == TransactionStatus.Posted
                        && t.Kind == TransactionKind.Expense))
                .ToArrayAsync(ct);
            foreach (var claim in claims)
            {
                if (claim.Status == ReimbursementStatus.NeedsSubmission && claim.SubmissionReminderOn is DateOnly reminder && reminder <= today)
                    due.Add(UserNotification.Create(userId, scope.HouseholdId, scope.MemberId, Submission, claim.Id,
                        reminder.ToString("yyyy-MM-dd"), now));
                if (claim.Status is (ReimbursementStatus.Submitted or ReimbursementStatus.PartiallyReceived)
                    && claim.OutstandingAmount > 0 && claim.ExpectedOn is DateOnly expected && expected < today)
                    due.Add(UserNotification.Create(userId, scope.HouseholdId, scope.MemberId, Overdue, claim.Id,
                        expected.ToString("yyyy-MM-dd"), now));
            }
            var rules = await db.Set<RecurringRule>().AsNoTracking()
                .Where(r => r.HouseholdId == scope.HouseholdId && r.HouseholdMemberId == scope.MemberId
                    && !r.IsStopped && !r.IsPaused && (r.IsBlocked || !r.Automatic && r.NextDueOn <= today))
                .ToArrayAsync(ct);
            foreach (var rule in rules)
            {
                if (rule.IsBlocked)
                    due.Add(UserNotification.Create(userId, scope.HouseholdId, scope.MemberId, Review, rule.Id,
                        rule.Version.ToString("N"), now));
                else if (!rule.Automatic && rule.NextDueOn is DateOnly next && next <= today)
                    due.Add(UserNotification.Create(userId, scope.HouseholdId, scope.MemberId, Confirmation, rule.Id,
                        next.ToString("yyyy-MM-dd"), now));
            }
        }
        var activeHouseholds = memberships.Select(m => m.HouseholdId).ToArray();
        var existing = await db.UserNotifications.Where(n => n.RecipientUserId == userId && n.ResolvedAt == null
            && (n.Type == Submission || n.Type == Overdue || n.Type == Confirmation || n.Type == Review || n.Type == MonthlyReview
                || !activeHouseholds.Contains(n.HouseholdId))).ToArrayAsync(ct);
        var keys = due.Select(n => (n.Type, n.TargetId, n.OccurrenceKey)).ToHashSet();
        var stale = existing.Where(n =>
            !activeHouseholds.Contains(n.HouseholdId)
            || IsReminder(n.Type) && !keys.Contains((n.Type, n.TargetId, n.OccurrenceKey))).ToArray();
        foreach (var row in stale) row.Resolve(now);
        // Look up only candidate occurrences. Historical read/dismissed rows still prevent
        // recreation, but years of unrelated history are never loaded into the inbox.
        var knownKeys = existing.Select(n => (n.Type, n.TargetId, n.OccurrenceKey)).ToHashSet();
        foreach (var group in due.GroupBy(n => n.Type))
        {
            foreach (var batch in group.Chunk(PageSize))
            {
                var type = group.Key;
                var ids = batch.Select(n => n.TargetId).ToArray();
                var occurrences = batch.Select(n => n.OccurrenceKey).ToArray();
                var known = await db.UserNotifications.AsNoTracking()
                    .Where(n => n.RecipientUserId == userId && n.Type == type
                        && ids.Contains(n.TargetId) && occurrences.Contains(n.OccurrenceKey))
                    .Select(n => new { n.Type, n.TargetId, n.OccurrenceKey }).ToArrayAsync(ct);
                knownKeys.UnionWith(known.Select(n => (n.Type, n.TargetId, n.OccurrenceKey)));
            }
        }
        var newlyDue = due.Where(n => !knownKeys.Contains((n.Type, n.TargetId, n.OccurrenceKey))).ToArray();
        db.UserNotifications.AddRange(newlyDue);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        if (stale.Length > 0 || newlyDue.Length > 0)
            await changes.ChangedAsync(userId, ct);
    }

    private async Task<List<UserNotification>> AuthorizedAsync(Guid userId, CancellationToken ct,
        bool reconcile = true, Guid? householdId = null, bool unreadOnly = false,
        bool readOnly = false, int? limit = null, bool readEntriesOnly = false, bool emailPendingOnly = false,
        bool emailReimbursements = true, bool emailRecurring = true)
    {
        if (reconcile) await ReconcileAsync(userId, ct);
        var query = (readOnly ? db.UserNotifications.AsNoTracking() : db.UserNotifications.AsQueryable())
            .Where(n => n.RecipientUserId == userId
            && n.ResolvedAt == null && n.DismissedAt == null);
        if (householdId is Guid household) query = query.Where(n => n.HouseholdId == household);
        if (unreadOnly) query = query.Where(n => n.ReadAt == null);
        if (readEntriesOnly) query = query.Where(n => n.ReadAt != null);
        if (emailPendingOnly) query = query.Where(n => n.EmailSentAt == null
            && (emailReimbursements && (n.Type == Submission || n.Type == Overdue)
                || emailRecurring && (n.Type == Confirmation || n.Type == Review)));
        var result = new List<UserNotification>();
        DateTimeOffset? before = null;
        Guid beforeId = Guid.Empty;
        while (true)
        {
            var page = query;
            if (before is DateTimeOffset timestamp)
                page = page.Where(n => n.CreatedAt < timestamp || (n.CreatedAt == timestamp && n.Id.CompareTo(beforeId) < 0));
            var rows = await page.OrderByDescending(n => n.CreatedAt).ThenByDescending(n => n.Id)
                .Take(limit is int ? PageSize : 1000).ToArrayAsync(ct);
            if (rows.Length == 0) break;
            var scopes = await ScopesAsync(userId, rows, ct);
            result.AddRange(rows.Where(n => Allowed(n, scopes)).Take(limit is int max ? max - result.Count : rows.Length));
            if (limit is int count && result.Count >= count) break;
            if (rows.Length < (limit is int ? PageSize : 1000)) break;
            before = rows[^1].CreatedAt;
            beforeId = rows[^1].Id;
        }
        return result;
    }

    public async Task<IReadOnlyList<NotificationItem>> ListAsync(Guid userId, Guid householdId, bool unreadOnly, CancellationToken ct)
    {
        await ReconcileAsync(userId, ct);
        var unread = await AuthorizedAsync(userId, ct, reconcile: false, householdId: householdId,
            unreadOnly: true, readOnly: true, limit: PageSize);
        var rows = new List<UserNotification>(unread);
        if (!unreadOnly && rows.Count < PageSize)
        {
            // Unread work stays reachable even when read history fills the inbox.
            var read = await AuthorizedAsync(userId, ct, reconcile: false, householdId: householdId,
                readOnly: true, limit: PageSize - rows.Count, readEntriesOnly: true);
            rows.AddRange(read);
        }
        return rows.Select(n => new NotificationItem(n.Id, n.HouseholdId, n.Type, n.TargetId, n.CreatedAt, n.ReadAt)).ToArray();
    }

    public async Task<int> UnreadCountAsync(Guid userId, Guid householdId, CancellationToken ct)
        => (await AuthorizedAsync(userId, ct, reconcile: false, householdId: householdId,
            unreadOnly: true, readOnly: true, limit: PageSize)).Count;

    // Delivery checks the same live membership and target authorization as the inbox.
    // It never reconciles from the morning email job or scans all claim/rule history.
    public async Task<IReadOnlyList<NotificationItem>> EmailCandidatesAsync(Guid userId, bool reimbursements, bool recurring, CancellationToken ct)
        => (await AuthorizedAsync(userId, ct, reconcile: false, unreadOnly: true,
                readOnly: true, limit: PageSize, emailPendingOnly: true,
                emailReimbursements: reimbursements, emailRecurring: recurring))
            .Select(n => new NotificationItem(n.Id, n.HouseholdId, n.Type, n.TargetId, n.CreatedAt, n.ReadAt)).ToArray();

    public async Task<bool> IsAuthorizedForPushAsync(Guid userId, Guid notificationId, CancellationToken ct)
    {
        var row = await db.UserNotifications.AsNoTracking().SingleOrDefaultAsync(n => n.Id == notificationId
            && n.RecipientUserId == userId && n.ReadAt == null && n.ResolvedAt == null && n.DismissedAt == null, ct);
        return row is not null && Allowed(row, await ScopesAsync(userId, [row], ct));
    }

    public async Task<ActivityPreview?> ActivityPreviewAsync(Guid userId, Guid id, CancellationToken ct)
    {
        var row = await db.UserNotifications.AsNoTracking().SingleOrDefaultAsync(n =>
            n.Id == id && n.RecipientUserId == userId && n.ReadAt == null
            && n.DismissedAt == null && n.ResolvedAt == null, ct);
        if (row is null || row.Type is not (TransactionCreated or TransactionUpdated or TransferCreated or TransferUpdated)
            || !Allowed(row, await ScopesAsync(userId, [row], ct)))
            return null;

        var actorName = await db.Users.Where(u => u.Id == row.ActorUserId
            && db.HouseholdMembers.Any(m => m.UserId == u.Id && m.HouseholdId == row.HouseholdId && m.LeftAtUtc == null))
            .Select(u => u.DisplayName).SingleOrDefaultAsync(ct);
        return new ActivityPreview(userId, row.Type, actorName?.Trim() ?? string.Empty);
    }

    public async Task<bool> MarkReadAsync(Guid userId, Guid id, CancellationToken ct)
    {
        var row = await AuthorizedEntryAsync(userId, id, ct);
        if (row is null) return false;
        if (row.ReadAt is not null) return true;
        row.MarkRead(clock.GetUtcNow());
        await db.SaveChangesAsync(ct);
        await changes.ChangedAsync(userId, ct);
        return true;
    }

    public async Task<int> MarkAllReadAsync(Guid userId, Guid householdId, CancellationToken ct)
    {
        var rows = (await AuthorizedAsync(userId, ct, householdId: householdId, unreadOnly: true)).ToArray();
        foreach (var row in rows) row.MarkRead(clock.GetUtcNow());
        await db.SaveChangesAsync(ct);
        if (rows.Length > 0) await changes.ChangedAsync(userId, ct);
        return rows.Length;
    }

    public async Task<bool> DismissAsync(Guid userId, Guid id, CancellationToken ct)
    {
        var row = await AuthorizedEntryAsync(userId, id, ct);
        if (row is null) return false;
        row.Dismiss(clock.GetUtcNow());
        await db.SaveChangesAsync(ct);
        await changes.ChangedAsync(userId, ct);
        return true;
    }

    private async Task<UserNotification?> AuthorizedEntryAsync(Guid userId, Guid id, CancellationToken ct)
    {
        await ReconcileAsync(userId, ct);
        var row = await db.UserNotifications.SingleOrDefaultAsync(n => n.Id == id && n.RecipientUserId == userId
            && n.ResolvedAt == null && n.DismissedAt == null, ct);
        if (row is null) return null;
        return Allowed(row, await ScopesAsync(userId, [row], ct)) ? row : null;
    }

    public async Task ReconcileAllAsync(CancellationToken ct)
    {
        // Keyset traversal avoids loading all users in memory during nightly maintenance.
        var after = Guid.Empty;
        while (true)
        {
            var users = await db.HouseholdMembers.IgnoreQueryFilters().AsNoTracking()
                .Where(m => m.LeftAtUtc == null && m.UserId.CompareTo(after) > 0)
                .Select(m => m.UserId).Distinct().OrderBy(id => id).Take(PageSize).ToArrayAsync(ct);
            if (users.Length == 0) break;
            foreach (var user in users)
            {
                await ReconcileAsync(user, ct);
                db.ChangeTracker.Clear();
            }
            after = users[^1];
        }
        // Someone who left their last household is absent from the active-member scan.
        // Sweep their unresolved entries as well, without materializing all recipients.
        after = Guid.Empty;
        while (true)
        {
            var users = await db.UserNotifications.AsNoTracking()
                .Where(n => n.ResolvedAt == null && n.RecipientUserId.CompareTo(after) > 0
                    && !db.HouseholdMembers.IgnoreQueryFilters().Any(m => m.UserId == n.RecipientUserId && m.LeftAtUtc == null))
                .Select(n => n.RecipientUserId).Distinct().OrderBy(id => id).Take(PageSize).ToArrayAsync(ct);
            if (users.Length == 0) break;
            foreach (var user in users)
            {
                await ReconcileAsync(user, ct);
                db.ChangeTracker.Clear();
            }
            after = users[^1];
        }
    }

    public Task ReconcileRecipientAsync(Guid userId, CancellationToken ct) => ReconcileAsync(userId, ct);
}

