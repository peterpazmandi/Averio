namespace Averio.Infrastructure.Email;

// One claim per recipient per Budapest calendar day. A crash cannot cause a
// second send on worker restart; failed attempts can be retried the next day.
internal sealed class NotificationEmailDigest
{
    public Guid RecipientUserId { get; private set; }
    public DateOnly LocalDate { get; private set; }
    public DateTimeOffset ClaimedAt { get; private set; }
    public DateTimeOffset? SentAt { get; private set; }
}
