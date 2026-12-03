using System.Text.Encodings.Web;
using Averio.Application.Notifications;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Hosting;

namespace Averio.Infrastructure.Email;

internal sealed class NotificationEmailDelivery(
    AverioDbContext db, INotificationInbox inbox, ITransactionalEmailSender sender,
    IOptions<EmailOptions> options,
    TimeProvider clock, ILogger<NotificationEmailDelivery> logger, IHostEnvironment? environment = null)
    : INotificationEmailDelivery, INotificationPreferences
{
    private static readonly TimeZoneInfo Budapest = TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest");
    private const string Submission = "ReimbursementSubmissionDue";
    private const string Overdue = "ReimbursementPaymentOverdue";
    private const string Confirmation = "RecurringConfirmationDue";
    private const string Review = "RecurringNeedsReview";

    public async Task<NotificationPreferences> GetAsync(Guid userId, CancellationToken ct)
    {
        var user = await db.Users.AsNoTracking().SingleAsync(u => u.Id == userId, ct);
        return new(user.NotificationEmailEnabled, user.NotificationEmailReimbursements,
            user.NotificationEmailRecurring, user.NotificationPushReminders, user.NotificationPushHouseholdActivity);
    }

    public async Task UpdateAsync(Guid userId, NotificationPreferences preferences, CancellationToken ct)
    {
        var user = await db.Users.SingleAsync(u => u.Id == userId, ct);
        user.NotificationEmailEnabled = preferences.EmailEnabled;
        user.NotificationEmailReimbursements = preferences.EmailReimbursements;
        user.NotificationEmailRecurring = preferences.EmailRecurring;
        user.NotificationPushReminders = preferences.PushReminders;
        user.NotificationPushHouseholdActivity = preferences.PushHouseholdActivity;
        await db.SaveChangesAsync(ct);
    }

    public async Task SendDueDigestsAsync(CancellationToken ct)
    {
        if (environment?.IsProduction() == true
            && (!string.Equals(options.Value.Provider, "Brevo", StringComparison.OrdinalIgnoreCase)
            || string.IsNullOrWhiteSpace(options.Value.BrevoApiKey) || string.IsNullOrWhiteSpace(options.Value.SenderEmail)))
        {
            logger.LogError("Email reminders need Brevo provider, API key and sender address in the Worker environment; no digest was claimed");
            return;
        }
        var now = clock.GetUtcNow();
        var localDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, Budapest).DateTime);
        var after = Guid.Empty;
        while (true)
        {
            // Only opted-in users with pending entries are visited. This query runs
            // once each morning, not on a timer throughout the day.
            var users = await (from n in db.UserNotifications.AsNoTracking()
                    join u in db.Users.AsNoTracking() on n.RecipientUserId equals u.Id
                    where n.RecipientUserId.CompareTo(after) > 0 && n.ResolvedAt == null
                        && n.DismissedAt == null && n.ReadAt == null && n.EmailSentAt == null
                        && u.EmailConfirmed && u.NotificationEmailEnabled
                        && ((u.NotificationEmailReimbursements && (n.Type == Submission || n.Type == Overdue))
                            || (u.NotificationEmailRecurring && (n.Type == Confirmation || n.Type == Review)))
                    select u.Id).Distinct().OrderBy(id => id).Take(100).ToArrayAsync(ct);
            if (users.Length == 0) break;
            foreach (var userId in users)
            {
                ct.ThrowIfCancellationRequested();
                try { await SendForUserAsync(userId, localDate, now, ct); }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (Exception exception) { logger.LogWarning(exception, "Notification digest deferred for recipient {UserId}", userId); }
                db.ChangeTracker.Clear();
            }
            after = users[^1];
        }
    }

    private async Task SendForUserAsync(Guid userId, DateOnly date, DateTimeOffset now, CancellationToken ct)
    {
        var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.Id == userId, ct);
        if (user is null || !user.EmailConfirmed || !user.NotificationEmailEnabled || string.IsNullOrWhiteSpace(user.Email)) return;

        var candidates = await inbox.EmailCandidatesAsync(userId,
            user.NotificationEmailReimbursements, user.NotificationEmailRecurring, ct);
        if (candidates.Count == 0) return;

        // The unique daily claim prevents repeat sends on a normal restart or
        // two simultaneous Worker instances. A failed send waits until tomorrow.
        var claimed = await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO notification_email_digests (recipient_user_id, local_date, claimed_at)
            VALUES ({userId}, {date}, {now}) ON CONFLICT DO NOTHING
            """, ct);
        if (claimed == 0) return;

        var (subject, body, action) = Copy(user.PreferredCulture, candidates.Count);
        var href = HtmlEncoder.Default.Encode(options.Value.FrontendBaseUrl.TrimEnd('/') + "/app/notifications");
        var logo = HtmlEncoder.Default.Encode(options.Value.LogoUrl);
        var html = $"""
            <!doctype html><html><head><meta charset="utf-8"></head>
            <body style="margin:0;padding:28px;background:#f3f8f6;font-family:Arial,sans-serif;color:#152033">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e4e7ec;border-left:4px solid #10b981;border-radius:16px">
            <tr><td style="padding:26px"><img src="{logo}" width="30" height="40" alt="" style="vertical-align:middle"> <strong style="font-size:23px">Averio</strong>
            <h1 style="font-size:22px">{HtmlEncoder.Default.Encode(subject)}</h1>
            <p style="line-height:1.6">{HtmlEncoder.Default.Encode(body)}</p>
            <p><a href="{href}" style="display:inline-block;background:#10b981;color:#052e24;padding:14px 20px;border-radius:10px;text-decoration:none;font-weight:bold">{HtmlEncoder.Default.Encode(action)}</a></p>
            </td></tr></table></td></tr></table></body></html>
            """;
        await sender.SendAsync(user.Email, subject, html, ct, "notification-reminder");

        var ids = candidates.Select(n => n.Id).ToArray();
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await db.UserNotifications.Where(n => ids.Contains(n.Id) && n.EmailSentAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(n => n.EmailSentAt, now), ct);
        await db.Set<NotificationEmailDigest>().Where(d => d.RecipientUserId == userId && d.LocalDate == date)
            .ExecuteUpdateAsync(set => set.SetProperty(d => d.SentAt, now), ct);
        await transaction.CommitAsync(ct);
    }

    private static (string Subject, string Body, string Action) Copy(string culture, int count) => culture switch
    {
        "de-DE" => ("Averio: Erinnerungen", $"Du hast {count} offene Erinnerung(en) in Averio. �ffne deine Benachrichtigungen, um sie zu pr�fen.", "Benachrichtigungen �ffnen"),
        "hu-HU" => ("Averio: eml�keztet�k", $"{count} teend� v�r r�d az Averi�ban. Nyisd meg az �rtes�t�seket az �ttekint�shez.", "�rtes�t�sek megnyit�sa"),
        _ => ("Averio: reminders", $"You have {count} reminder(s) awaiting review in Averio. Open your notifications to see them.", "Open notifications"),
    };
}

