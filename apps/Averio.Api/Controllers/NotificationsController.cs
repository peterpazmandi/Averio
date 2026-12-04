using System.Security.Claims;
using Averio.Application.Notifications;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Averio.Api.Controllers;

[Authorize, ApiController, Route("api/v1/notifications")]
public sealed class NotificationsController(INotificationInbox inbox, INotificationPreferences preferences,
    IWebPushSubscriptions pushSubscriptions, IConfiguration configuration) : ControllerBase
{
    private Guid UserId => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    /// <summary>Gets the signed-in user's email reminder preferences. Email is off by default.</summary>
    [HttpGet("preferences")]
    [ProducesResponseType<NotificationPreferences>(StatusCodes.Status200OK)]
    public Task<NotificationPreferences> GetPreferences(CancellationToken ct)
        => preferences.GetAsync(UserId, ct);

    /// <summary>Updates the signed-in user's email reminder preferences.</summary>
    [HttpPut("preferences")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> UpdatePreferences(NotificationPreferences request, CancellationToken ct)
    {
        await preferences.UpdateAsync(UserId, request, ct);
        return NoContent();
    }

    /// <summary>Returns the public VAPID key used by this environment, or an empty key when push is not configured.</summary>
    [HttpGet("web-push/public-key")]
    [ProducesResponseType<WebPushPublicKey>(StatusCodes.Status200OK)]
    public IActionResult GetWebPushPublicKey()
    {
        var key = configuration["Notifications:WebPush:PublicKey"];
        return Ok(new WebPushPublicKey(key ?? string.Empty));
    }

    /// <summary>Registers or renews this browser's subscription for the signed-in user.</summary>
    [HttpPut("web-push/subscriptions")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> SaveWebPushSubscription(WebPushSubscriptionRequest request, CancellationToken ct)
    {
        if (!Uri.TryCreate(request.Endpoint, UriKind.Absolute, out var endpoint)
            || endpoint.Scheme != Uri.UriSchemeHttps || request.Endpoint.Length > 2048
            || string.IsNullOrWhiteSpace(request.P256dh) || request.P256dh.Length > 256
            || string.IsNullOrWhiteSpace(request.Auth) || request.Auth.Length > 256)
            return BadRequest(new ValidationProblemDetails(new Dictionary<string, string[]> { ["subscription"] = ["Invalid web push subscription."] }));
        if (string.IsNullOrWhiteSpace(configuration["Notifications:WebPush:PublicKey"]))
            return Problem(statusCode: StatusCodes.Status503ServiceUnavailable, title: "Web Push is not configured.");
        await pushSubscriptions.SaveAsync(UserId, request, ct);
        return NoContent();
    }

    /// <summary>Removes only the calling browser's subscription. Endpoints are never returned or logged.</summary>
    [HttpDelete("web-push/subscriptions")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> RemoveWebPushSubscription([FromBody] RemoveWebPushSubscriptionRequest request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Endpoint) || request.Endpoint.Length > 2048
            || !Uri.TryCreate(request.Endpoint, UriKind.Absolute, out var endpoint) || endpoint.Scheme != Uri.UriSchemeHttps)
            return BadRequest(new ValidationProblemDetails(new Dictionary<string, string[]> { ["endpoint"] = ["Invalid subscription endpoint."] }));
        await pushSubscriptions.RemoveAsync(UserId, request.Endpoint, ct);
        return NoContent();
    }

    /// <summary>Lists the signed-in user's currently authorized active notifications.</summary>
    [HttpGet]
    public Task<IReadOnlyList<NotificationItem>> List([FromQuery] Guid householdId, [FromQuery] bool unreadOnly, CancellationToken ct)
        => inbox.ListAsync(UserId, householdId, unreadOnly, ct);

    /// <summary>Counts authorized, active unread notifications for the signed-in user.</summary>
    [HttpGet("unread-count")]
    public async Task<UnreadNotificationCount> Count([FromQuery] Guid householdId, CancellationToken ct)
        => new(await inbox.UnreadCountAsync(UserId, householdId, ct));

    [HttpGet("{id:guid}/preview")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<ActivityPreview>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Preview(Guid id, CancellationToken ct)
    {
        var preview = await inbox.ActivityPreviewAsync(UserId, id, ct);
        return preview is null ? NotFound() : Ok(preview);
    }

    [HttpPut("{id:guid}/read")]
    public async Task<IActionResult> Read(Guid id, CancellationToken ct)
        => await inbox.MarkReadAsync(UserId, id, ct) ? NoContent() : NotFound();

    [HttpPut("read-all")]
    public async Task<IActionResult> ReadAll([FromQuery] Guid householdId, CancellationToken ct)
    {
        await inbox.MarkAllReadAsync(UserId, householdId, ct);
        return NoContent();
    }

    [HttpPut("{id:guid}/dismiss")]
    public async Task<IActionResult> Dismiss(Guid id, CancellationToken ct)
        => await inbox.DismissAsync(UserId, id, ct) ? NoContent() : NotFound();
}

public sealed record UnreadNotificationCount(int Count);
public sealed record WebPushPublicKey(string PublicKey);
public sealed record RemoveWebPushSubscriptionRequest(string Endpoint);

