namespace Averio.Infrastructure.Persistence;

// Endpoint and key material are credentials. Never include these values in logs or API responses.
public sealed class WebPushSubscription
{
    private WebPushSubscription() { }

    public Guid Id { get; private set; }
    public Guid UserId { get; private set; }
    public string Endpoint { get; private set; } = null!;
    public string P256dh { get; private set; } = null!;
    public string Auth { get; private set; } = null!;
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }

    public static WebPushSubscription Create(Guid userId, string endpoint, string p256dh, string auth, DateTimeOffset now)
        => new() { Id = Guid.NewGuid(), UserId = userId, Endpoint = endpoint, P256dh = p256dh,
            Auth = auth, CreatedAt = now, UpdatedAt = now };

    public void Renew(string p256dh, string auth, DateTimeOffset now)
    { P256dh = p256dh; Auth = auth; UpdatedAt = now; }
}

public sealed class NotificationPushOutbox
{
    private NotificationPushOutbox() { }

    public Guid Id { get; private set; }
    public Guid NotificationId { get; private set; }
    public Guid RecipientUserId { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset AvailableAt { get; private set; }
    public DateTimeOffset? LeaseUntil { get; private set; }
    public DateTimeOffset? CompletedAt { get; private set; }
    public int Attempts { get; private set; }

    public static NotificationPushOutbox Create(Guid notificationId, Guid recipientUserId, DateTimeOffset now)
        => new() { Id = Guid.NewGuid(), NotificationId = notificationId, RecipientUserId = recipientUserId,
            CreatedAt = now, AvailableAt = now };

    public void Claim(DateTimeOffset until) { Attempts++; LeaseUntil = until; }
    public void RetryAt(DateTimeOffset at) { AvailableAt = at; LeaseUntil = null; }
    public void Complete(DateTimeOffset at) { CompletedAt = at; LeaseUntil = null; }
}

