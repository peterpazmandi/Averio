using Averio.Infrastructure.Email;
using Averio.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Averio.Infrastructure.Persistence.Configurations;

internal sealed class NotificationEmailDigestConfiguration : IEntityTypeConfiguration<NotificationEmailDigest>
{
    public void Configure(EntityTypeBuilder<NotificationEmailDigest> b)
    {
        b.ToTable("notification_email_digests");
        b.HasKey(x => new { x.RecipientUserId, x.LocalDate });
        b.Property(x => x.RecipientUserId).HasColumnName("recipient_user_id");
        b.Property(x => x.LocalDate).HasColumnName("local_date");
        b.Property(x => x.ClaimedAt).HasColumnName("claimed_at");
        b.Property(x => x.SentAt).HasColumnName("sent_at");
        b.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.RecipientUserId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
