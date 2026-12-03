using Averio.Application.Notifications;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Averio.Worker;

internal sealed class WebPushDeliveryWorker(
    IServiceScopeFactory scopes,
    TimeProvider clock,
    ILogger<WebPushDeliveryWorker> logger) : BackgroundService
{
    private static readonly TimeSpan RecoveryInterval = TimeSpan.FromSeconds(15);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // A bounded, indexed outbox claim recovers work after either process restarts.
        // It never reads notifications, claims, or subscriptions beyond the next batch.
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<IWebPushDelivery>().SendPendingAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception exception)
            {
                logger.LogWarning("Web Push outbox pass failed: ExceptionType={ExceptionType}, HResult={HResult}",
                    exception.GetType().Name, exception.HResult);
            }
            await Task.Delay(RecoveryInterval, clock, stoppingToken);
        }
    }
}

