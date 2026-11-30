namespace Averio.Application.Notifications;

public sealed record NotificationPreferences(bool EmailEnabled, bool EmailReimbursements, bool EmailRecurring);

public interface INotificationPreferences
{
    Task<NotificationPreferences> GetAsync(Guid userId, CancellationToken ct);
    Task UpdateAsync(Guid userId, NotificationPreferences preferences, CancellationToken ct);
}
