using Averio.Application.Notifications;
using Averio.Domain.Notifications;
using Averio.Infrastructure;
using Averio.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

internal static class WebPushVerification
{
    public static async Task RunAsync(IServiceProvider provider, Fixture fixture, MutableTimeProvider clock)
    {
        var ct = CancellationToken.None;
        await using var scope = provider.CreateAsyncScope();
        var services = scope.ServiceProvider;
        var db = services.GetRequiredService<AverioDbContext>();
        var subscriptionModel = db.Model.FindEntityType(typeof(WebPushSubscription))
            ?? throw new Exception("Web Push subscription persistence model is missing.");
        if (subscriptionModel.GetTableName() != "web_push_subscriptions"
            || subscriptionModel.GetIndexes().All(index => index.GetDatabaseName() != "ux_web_push_subscriptions_endpoint"))
            throw new Exception("Web Push device endpoints are not uniquely constrained.");
        var outboxModel = db.Model.FindEntityType(typeof(NotificationPushOutbox))
            ?? throw new Exception("Notification push outbox persistence model is missing.");
        if (outboxModel.GetTableName() != "notification_push_outbox"
            || outboxModel.GetIndexes().All(index => index.GetDatabaseName() != "ix_notification_push_outbox_pending"))
            throw new Exception("The durable notification outbox is missing its bounded claim index.");
        var preferences = services.GetRequiredService<INotificationPreferences>();
        var initial = await preferences.GetAsync(fixture.OwnerUserId, ct);
        if (initial.PushReminders || initial.PushHouseholdActivity)
            throw new Exception("Web Push categories must default off.");
        await preferences.UpdateAsync(fixture.OwnerUserId,
            new NotificationPreferences(true, false, true, true, false), ct);
        var changed = await preferences.GetAsync(fixture.OwnerUserId, ct);
        if (!changed.EmailEnabled || changed.EmailReimbursements || !changed.EmailRecurring
            || !changed.PushReminders || changed.PushHouseholdActivity)
            throw new Exception("Web Push preferences were not persisted separately from email preferences.");

        var subscriptions = services.GetRequiredService<IWebPushSubscriptions>();
        const string endpointA = "https://push.example.test/device-a";
        const string endpointB = "https://push.example.test/device-b";
        await subscriptions.SaveAsync(fixture.OwnerUserId, new(endpointA, "p256dh-a", "auth-a"), ct);
        await subscriptions.SaveAsync(fixture.OwnerUserId, new(endpointB, "p256dh-b", "auth-b"), ct);
        await subscriptions.SaveAsync(fixture.OwnerUserId, new(endpointA, "p256dh-a-renewed", "auth-a-renewed"), ct);
        var devices = await db.WebPushSubscriptions.Where(x => x.UserId == fixture.OwnerUserId).ToArrayAsync(ct);
        if (devices.Length != 2 || devices.Single(x => x.Endpoint == endpointA).P256dh != "p256dh-a-renewed")
            throw new Exception("Multiple Web Push devices or subscription renewal failed.");
        await subscriptions.RemoveAsync(fixture.MemberUserId, endpointB, ct);
        if (await db.WebPushSubscriptions.CountAsync(x => x.UserId == fixture.OwnerUserId, ct) != 2)
            throw new Exception("One user removed another user's Web Push device.");
        await subscriptions.RemoveAsync(fixture.OwnerUserId, endpointA, ct);
        if (await db.WebPushSubscriptions.CountAsync(x => x.UserId == fixture.OwnerUserId, ct) != 1)
            throw new Exception("Disabling one device removed another device subscription.");
        await subscriptions.RemoveAsync(fixture.OwnerUserId, endpointB, ct);

        var member = await db.HouseholdMembers.SingleAsync(x => x.Id == fixture.OwnerMemberId, ct);
        var notification = UserNotification.Create(fixture.OwnerUserId, fixture.HouseholdId, member.Id,
            "RecurringConfirmationDue", Guid.NewGuid(), "web-push-outbox-verification", clock.GetUtcNow());
        db.UserNotifications.Add(notification);
        await db.SaveChangesAsync(ct);
        if (!await db.NotificationPushOutboxRows.AnyAsync(x => x.NotificationId == notification.Id
                && x.RecipientUserId == fixture.OwnerUserId && x.CompletedAt == null, ct))
            throw new Exception("Notification and Web Push outbox entry were not committed together.");

        var empty = new ConfigurationBuilder().AddInMemoryCollection().Build();
        if (WebPushConfiguration.Validate(empty)) throw new Exception("Web Push must remain disabled when VAPID settings are absent.");
        var partial = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Notifications:WebPush:PublicKey"] = new string('a', 87),
        }).Build();
        var partialRejected = false;
        try { WebPushConfiguration.Validate(partial); }
        catch (InvalidOperationException) { partialRejected = true; }
        if (!partialRejected) throw new Exception("Partial VAPID configuration was accepted.");
    }
}

