using Averio.Application.Notifications;
using Microsoft.EntityFrameworkCore;

namespace Averio.Infrastructure.Persistence.Repositories;

internal sealed class WebPushSubscriptions(AverioDbContext db, TimeProvider clock) : IWebPushSubscriptions
{
    public async Task SaveAsync(Guid userId, WebPushSubscriptionRequest request, CancellationToken ct)
    {
        var existing = await db.WebPushSubscriptions.SingleOrDefaultAsync(x => x.Endpoint == request.Endpoint, ct);
        if (existing is null)
            db.WebPushSubscriptions.Add(WebPushSubscription.Create(userId, request.Endpoint, request.P256dh, request.Auth, clock.GetUtcNow()));
        else if (existing.UserId == userId)
            existing.Renew(request.P256dh, request.Auth, clock.GetUtcNow());
        else
        {
            db.WebPushSubscriptions.Remove(existing);
            db.WebPushSubscriptions.Add(WebPushSubscription.Create(userId, request.Endpoint, request.P256dh, request.Auth, clock.GetUtcNow()));
        }
        await db.SaveChangesAsync(ct);
    }

    public async Task RemoveAsync(Guid userId, string endpoint, CancellationToken ct)
    {
        await db.WebPushSubscriptions.Where(x => x.UserId == userId && x.Endpoint == endpoint)
            .ExecuteDeleteAsync(ct);
    }
}

