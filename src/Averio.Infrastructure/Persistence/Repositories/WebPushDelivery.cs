using System.Text.Json;
using Averio.Application.Notifications;
using Averio.Domain.Notifications;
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
    private bool configurationWarningLogged;

    public async Task SendPendingAsync(CancellationToken ct)
    {
        var subject = configuration["Notifications:WebPush:VapidSubject"];
        var publicKey = configuration["Notifications:WebPush:PublicKey"];
        var privateKey = configuration["Notifications:WebPush:PrivateKey"];
        if (string.IsNullOrWhiteSpace(subject) || string.IsNullOrWhiteSpace(publicKey) || string.IsNullOrWhiteSpace(privateKey))
        {
            if (!configurationWarningLogged)
            {
                logger.LogWarning(
                    "Web Push delivery is disabled because one or more required VAPID settings are missing. Setting names: {SettingNames}",
                    "Notifications:WebPush:VapidSubject, Notifications:WebPush:PublicKey, Notifications:WebPush:PrivateKey");
                configurationWarningLogged = true;
            }
            return;
        }

        configurationWarningLogged = false;
        var pending = await ClaimAsync(ct);
        if (pending.Count > 0)
            logger.LogInformation("Claimed {DispatchCount} Web Push dispatches for delivery", pending.Count);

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

        if (notification is not null)
            LogNotificationDispatch(LogLevel.Information, dispatch, notification,
                "Processing Web Push dispatch {DispatchId}, attempt {Attempt}",
                dispatch.Id, dispatch.Attempts);
        else
            LogDispatch(LogLevel.Information, dispatch,
                "Processing Web Push dispatch {DispatchId}, notification {NotificationId} is no longer available, attempt {Attempt}",
                dispatch.Id, dispatch.NotificationId, dispatch.Attempts);
        if (user is null || notification is null)
        {
            LogDispatch(LogLevel.Information, dispatch,
                "Skipping Web Push dispatch {DispatchId}: recipient or notification no longer exists",
                dispatch.Id);
            await CompleteAsync(dispatch.Id, ct);
            return;
        }

        var categoryEnabled = notification.Type switch
        {
            "ReimbursementSubmissionDue" or "ReimbursementPaymentOverdue" or "RecurringConfirmationDue" or "RecurringNeedsReview" or "MonthlyStatisticsReview"
                => user.NotificationPushReminders,
            "HouseholdTransactionCreated" or "HouseholdTransactionUpdated" or "HouseholdTransferCreated" or "HouseholdTransferUpdated"
                => user.NotificationPushHouseholdActivity,
            _ => false
        };
        if (!categoryEnabled)
        {
            LogNotificationDispatch(LogLevel.Information, dispatch, notification,
                "Skipping Web Push dispatch {DispatchId}: notification type is disabled by recipient preferences",
                dispatch.Id);
            await CompleteAsync(dispatch.Id, ct);
            return;
        }

        if (!await inbox.IsAuthorizedForPushAsync(user.Id, notification.Id, ct))
        {
            LogNotificationDispatch(LogLevel.Information, dispatch, notification,
                "Skipping Web Push dispatch {DispatchId}: notification is no longer authorized or active",
                dispatch.Id);
            await CompleteAsync(dispatch.Id, ct);
            return;
        }

        var subscriptions = await db.WebPushSubscriptions.AsNoTracking().Where(x => x.UserId == user.Id).ToArrayAsync(ct);
        if (subscriptions.Length == 0)
        {
            LogNotificationDispatch(LogLevel.Information, dispatch, notification,
                "Skipping Web Push dispatch {DispatchId}: recipient has no registered device subscriptions",
                dispatch.Id);
            await CompleteAsync(dispatch.Id, ct);
            return;
        }

        // The payload is intentionally only an inbox pointer and language. Labels are generated
        // by the service worker. Financial values, event types and target IDs never leave the API.
        var payload = JsonSerializer.Serialize(new { notificationId = notification.Id, culture = user.PreferredCulture });
        var vapid = new VapidDetails(subject, publicKey, privateKey);
        var client = new WebPushClient();
        var transientFailure = false;
        var acceptedCount = 0;
        var expiredCount = 0;
        foreach (var subscription in subscriptions)
        {
            try
            {
                await client.SendNotificationAsync(new PushSubscription(subscription.Endpoint, subscription.P256dh, subscription.Auth),
                    payload, vapid, ct);
                acceptedCount++;
            }
            catch (WebPushException ex) when (ex.StatusCode is System.Net.HttpStatusCode.Gone or System.Net.HttpStatusCode.NotFound)
            {
                // Endpoint and key material are credentials and are never written to logs.
                expiredCount++;
                await db.WebPushSubscriptions.Where(x => x.Id == subscription.Id).ExecuteDeleteAsync(ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                transientFailure = true;
                LogNotificationDispatch(LogLevel.Warning, dispatch, notification,
                    "Web Push provider rejected dispatch {DispatchId} on attempt {Attempt}: ExceptionType={ExceptionType}, StatusCode={StatusCode}",
                    dispatch.Id, dispatch.Attempts, ex.GetType().Name, (ex as WebPushException)?.StatusCode);
            }
        }

        if (acceptedCount > 0)
            LogNotificationDispatch(LogLevel.Information, dispatch, notification,
                "Web Push provider accepted dispatch {DispatchId} for {AcceptedSubscriptionCount} device subscription(s)",
                dispatch.Id, acceptedCount);
        if (expiredCount > 0)
            LogNotificationDispatch(LogLevel.Information, dispatch, notification,
                "Removed {ExpiredSubscriptionCount} expired device subscription(s) for dispatch {DispatchId}",
                expiredCount, dispatch.Id);

        if (transientFailure && dispatch.Attempts < MaxAttempts)
        {
            var delayMinutes = dispatch.Attempts switch { 1 => 1, 2 => 5, 3 => 15, 4 => 60, _ => 240 };
            var retryAt = clock.GetUtcNow().AddMinutes(delayMinutes);
            await RetryAsync(dispatch.Id, retryAt, ct);
            LogNotificationDispatch(LogLevel.Warning, dispatch, notification,
                "Scheduled Web Push dispatch {DispatchId} for retry {NextAttempt} at {RetryAtUtc}",
                dispatch.Id, dispatch.Attempts + 1, retryAt);
            return;
        }
        if (transientFailure)
            LogNotificationDispatch(LogLevel.Warning, dispatch, notification,
                "Web Push dispatch {DispatchId} reached the retry limit after attempt {Attempt}",
                dispatch.Id, dispatch.Attempts);
        await CompleteAsync(dispatch.Id, ct);
    }

    private void LogNotificationDispatch(LogLevel level, NotificationPushOutbox dispatch,
        UserNotification notification, string message, params object?[] values)
    {
        var enrichedValues = new object?[values.Length + 2];
        enrichedValues[0] = notification.Type;
        enrichedValues[1] = notification.CreatedAt.ToUniversalTime();
        Array.Copy(values, 0, enrichedValues, 2, values.Length);
        LogDispatch(level, dispatch,
            "NotificationType={NotificationType} NotificationCreatedAtUtc={NotificationCreatedAtUtc} " + message,
            enrichedValues);
    }

    private void LogDispatch(LogLevel level, NotificationPushOutbox dispatch, string message, params object?[] values)
    {
        var arguments = new object?[values.Length + 2];
        arguments[0] = clock.GetUtcNow();
        arguments[1] = dispatch.CreatedAt.ToUniversalTime();
        Array.Copy(values, 0, arguments, 2, values.Length);
        logger.Log(level,
            "EventAtUtc={EventAtUtc} DispatchCreatedAtUtc={DispatchCreatedAtUtc} " + message,
            arguments);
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
