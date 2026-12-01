using System.Collections.Concurrent;
using Averio.Application.Notifications;

internal sealed class RecordingNotificationChangePublisher : INotificationChangePublisher
{
    public ConcurrentQueue<Guid> Recipients { get; } = new();

    public Task ChangedAsync(Guid recipientUserId, CancellationToken ct)
    {
        Recipients.Enqueue(recipientUserId);
        return Task.CompletedTask;
    }
}
