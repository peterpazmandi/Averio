using Averio.Domain.Households;
using Microsoft.AspNetCore.Identity;

namespace Averio.Infrastructure.Identity;

public sealed class ApplicationUser
    : IdentityUser<Guid>
{
    public string? DisplayName { get; set; }

    public byte[]? ProfilePicture { get; set; }

    public string PreferredCulture { get; set; } =
        "en-US";

    // Email is opt-in; the private in-app inbox remains available to everyone.
    public bool NotificationEmailEnabled { get; set; }
    public bool NotificationEmailReimbursements { get; set; } = true;
    public bool NotificationEmailRecurring { get; set; } = true;

    // Web Push is a separate opt-in channel and remains off for existing and new users.
    public bool NotificationPushReminders { get; set; }
    public bool NotificationPushHouseholdActivity { get; set; }

    public DateTimeOffset CreatedAtUtc { get; set; }

    public DateTimeOffset? LastLoginAtUtc { get; set; }


}

