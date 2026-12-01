using Averio.Application.Notifications;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Averio.Worker;

internal sealed class WorkerNotificationChangePublisher(
    HttpClient http, IConfiguration configuration, ILogger<WorkerNotificationChangePublisher> logger)
    : INotificationChangePublisher
{
    public async Task ChangedAsync(Guid recipientUserId, CancellationToken ct)
    {
        var baseUrl = configuration["Notifications:ApiBaseUrl"];
        var secret = configuration["Notifications:WorkerSignalKey"];
        if (string.IsNullOrWhiteSpace(baseUrl) || string.IsNullOrWhiteSpace(secret)) return;

        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post,
                $"{baseUrl.TrimEnd('/')}/internal/notifications/{recipientUserId:D}/changed");
            request.Headers.Add("X-Averio-Notification-Key", secret);
            using var response = await http.SendAsync(request, ct);
            response.EnsureSuccessStatusCode();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // A missed hint is repaired on the next authenticated inbox read.
            logger.LogWarning(ex, "Could not deliver notification refresh for user {UserId}", recipientUserId);
        }
    }
}
