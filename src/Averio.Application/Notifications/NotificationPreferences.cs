namespace Averio.Application.Notifications;

public sealed record NotificationPreferences(
    bool EmailEnabled,
    bool EmailReimbursements,
    bool EmailRecurring,
    bool PushReminders = false,
    bool PushHouseholdActivity = false);

public interface INotificationPreferences
{
    Task<NotificationPreferences> GetAsync(Guid userId, CancellationToken ct);
    Task UpdateAsync(Guid userId, NotificationPreferences preferences, CancellationToken ct);
}

public sealed record WebPushSubscriptionRequest(string Endpoint, string P256dh, string Auth);

public interface IWebPushSubscriptions
{
    Task SaveAsync(Guid userId, WebPushSubscriptionRequest subscription, CancellationToken ct);
    Task RemoveAsync(Guid userId, string endpoint, CancellationToken ct);
}

public interface IWebPushDelivery
{
    Task SendPendingAsync(CancellationToken ct);
}

