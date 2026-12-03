using System.Text.Json;
using Averio.Application.Notifications;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using WebPush;

namespace Averio.Infrastructure.Persistence.Repositories;

internal sealed class WebPushDelivery(
    AverioDbContext db,
    INotificationInbox inbox,
    IConfiguration configuration,
    TimeProvider clock,
    ILogger<WebPushDelivery> logger) : IWebPushDelivery
{
    private const int BatchSize = 25;
    private const int MaxAttempts = 6;
    private static readonly TimeSpan LeaseDuration = TimeSpan.FromMinutes(2);

    public async Task SendPendingAsync(CancellationToken ct)
    {
        var subject = configuration["Notifications:WebPush:VapidSubject"];
        var publicKey = configuration["Notifications:WebPush:PublicKey"];
        var privateKey = configuration["Notifications:WebPush:PrivateKey"];
        if (string.IsNullOrWhiteSpace(subject) || string.IsNullOrWhiteSpace(publicKey) || string.IsNullOrWhiteSpace(privateKey))
            return;

        var pending = await ClaimAsync(ct);
        foreach (var dispatch in pending)
        {
            ct.ThrowIfCancellationRequested();
            await DispatchAsync(dispatch, subject, publicKey, privateKey, ct);
            db.ChangeTracker.Clear();
        }
    }

    private async Task<IReadOnlyList<NotificationPushOutbox>> ClaimAsync(CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var rows = await db.NotificationPushOutboxRows.FromSqlInterpolated($"""
            SELECT * FROM notification_push_outbox
            WHERE completed_at IS NULL AND available_at <= {now}
              AND (lease_until IS NULL OR lease_until < {now})
            ORDER BY created_at
            LIMIT {BatchSize}
            FOR UPDATE SKIP LOCKED
            """).ToArrayAsync(ct);
        foreach (var row in rows) row.Claim(now + LeaseDuration);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return rows;
    }

    private async Task DispatchAsync(NotificationPushOutbox dispatch, string subject, string publicKey,
        string privateKey, CancellationToken ct)
    {
        var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(x => x.Id == dispatch.RecipientUserId, ct);
        var notification = await db.UserNotifications.AsNoTracking().SingleOrDefaultAsync(x => x.Id == dispatch.NotificationId
            && x.RecipientUserId == dispatch.RecipientUserId, ct);
        var categoryEnabled = notification is not null && (notification.Type switch
        {
            "ReimbursementSubmissionDue" or "ReimbursementPaymentOverdue" or "RecurringConfirmationDue" or "RecurringNeedsReview"
                => user?.NotificationPushReminders == true,
            "HouseholdTransactionCreated" or "HouseholdTransactionUpdated" or "HouseholdTransferCreated" or "HouseholdTransferUpdated"
                => user?.NotificationPushHouseholdActivity == true,
            _ => false
        });
        if (user is null || notification is null || !categoryEnabled
            || !await inbox.IsAuthorizedForPushAsync(user.Id, notification.Id, ct))
        {
            await CompleteAsync(dispatch.Id, ct);
            return;
        }

        var subscriptions = await db.WebPushSubscriptions.AsNoTracking().Where(x => x.UserId == user.Id).ToArrayAsync(ct);
        if (subscriptions.Length == 0)
        {
            await CompleteAsync(dispatch.Id, ct);
            return;
        }

        // The payload is intentionally only an inbox pointer and language. Labels are generated
        // by the service worker. Financial values, event types and target IDs never leave the API.
        var payload = JsonSerializer.Serialize(new { notificationId = notification.Id, culture = user.PreferredCulture });
        var vapid = new VapidDetails(subject, publicKey, privateKey);
        var client = new WebPushClient();
        var transientFailure = false;
        foreach (var subscription in subscriptions)
        {
            try
            {
                await client.SendNotificationAsync(new PushSubscription(subscription.Endpoint, subscription.P256dh, subscription.Auth),
                    payload, vapid, ct);
            }
            catch (WebPushException ex) when (ex.StatusCode is System.Net.HttpStatusCode.Gone or System.Net.HttpStatusCode.NotFound)
            {
                // Endpoint and key material are credentials and are never written to logs.
                await db.WebPushSubscriptions.Where(x => x.Id == subscription.Id).ExecuteDeleteAsync(ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                transientFailure = true;
                logger.LogWarning("Web Push send failed for dispatch {DispatchId}: ExceptionType={ExceptionType}, StatusCode={StatusCode}",
                    dispatch.Id, ex.GetType().Name, (ex as WebPushException)?.StatusCode);
            }
        }

        if (transientFailure && dispatch.Attempts < MaxAttempts)
        {
            var delayMinutes = dispatch.Attempts switch { 1 => 1, 2 => 5, 3 => 15, 4 => 60, _ => 240 };
            await RetryAsync(dispatch.Id, clock.GetUtcNow().AddMinutes(delayMinutes), ct);
            return;
        }
        if (transientFailure)
            logger.LogWarning("Web Push dispatch {DispatchId} reached the retry limit", dispatch.Id);
        await CompleteAsync(dispatch.Id, ct);
    }

    private async Task CompleteAsync(Guid id, CancellationToken ct)
        => await db.NotificationPushOutboxRows.Where(x => x.Id == id && x.CompletedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.CompletedAt, clock.GetUtcNow())
                .SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null), ct);

    private async Task RetryAsync(Guid id, DateTimeOffset at, CancellationToken ct)
        => await db.NotificationPushOutboxRows.Where(x => x.Id == id && x.CompletedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.AvailableAt, at)
                .SetProperty(x => x.LeaseUntil, (DateTimeOffset?)null), ct);
}

