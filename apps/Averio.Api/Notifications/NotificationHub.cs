using System.Security.Claims;
using Averio.Application.Notifications;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace Averio.Api.Notifications;

[Authorize]
public sealed class NotificationHub(IConfiguration configuration) : Hub
{
    public override Task OnConnectedAsync()
    {
        var origin = Context.GetHttpContext()?.Request.Headers.Origin.ToString();
        var allowed = configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
        if (!string.IsNullOrEmpty(origin) && !allowed.Contains(origin, StringComparer.Ordinal))
        {
            Context.Abort();
            return Task.CompletedTask;
        }
        return base.OnConnectedAsync();
    }
}

public sealed class NotificationUserIdProvider : IUserIdProvider
{
    public string? GetUserId(HubConnectionContext connection)
    {
        var raw = connection.User?.FindFirstValue(ClaimTypes.NameIdentifier);
        return Guid.TryParse(raw, out var userId) ? userId.ToString("D") : null;
    }
}

public sealed class SignalRNotificationChangePublisher(
    IHubContext<NotificationHub> hub, ILogger<SignalRNotificationChangePublisher> logger) : INotificationChangePublisher
{
    public async Task ChangedAsync(Guid recipientUserId, CancellationToken ct)
    {
        try
        {
            await hub.Clients.User(recipientUserId.ToString("D")).SendAsync("NotificationChanged", ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // A realtime hint is best effort; the committed inbox remains authoritative.
            logger.LogWarning(ex, "Could not push notification refresh to user {UserId}", recipientUserId);
        }
    }
}
