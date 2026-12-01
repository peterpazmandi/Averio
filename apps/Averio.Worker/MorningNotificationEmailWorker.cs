using Averio.Application.Notifications;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Averio.Worker;

internal sealed class MorningNotificationEmailWorker(
    IServiceScopeFactory scopes, TimeProvider clock, ILogger<MorningNotificationEmailWorker> logger) : BackgroundService
{
    private static readonly TimeZoneInfo Budapest = TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest");
    private static readonly TimeOnly Morning = new(9, 0);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        DateOnly? attemptedDate = null;
        while (!stoppingToken.IsCancellationRequested)
        {
            var now = clock.GetUtcNow();
            var date = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, Budapest).DateTime);
            var local = date.ToDateTime(Morning);
            var runAt = new DateTimeOffset(local, Budapest.GetUtcOffset(local));
            if (runAt <= now && attemptedDate != date)
                runAt = now; // Catch up once after a restart without a recurring DB poll.
            else if (runAt <= now)
            {
                local = date.AddDays(1).ToDateTime(Morning);
                runAt = new DateTimeOffset(local, Budapest.GetUtcOffset(local));
            }
            logger.LogInformation("Next notification email digest run: {RunAt} Europe/Budapest", runAt);
            await Task.Delay(runAt - now, clock, stoppingToken);
            await NightlyJobRetry.RunAsync("Notification email digests", async ct =>
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<INotificationEmailDelivery>().SendDueDigestsAsync(ct);
            }, clock, logger, stoppingToken);
            attemptedDate = date;
        }
    }
}
