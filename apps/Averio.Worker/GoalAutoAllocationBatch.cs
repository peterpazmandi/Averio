using Averio.Application.Goals;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Averio.Worker;

public sealed class GoalAutoAllocationBatch(
    IServiceScopeFactory scopes, TimeProvider clock, ILogger<GoalAutoAllocationBatch> logger)
{
    public async Task RunAsync(CancellationToken ct)
    {
        List<Guid> ids;
        await using (var scope = scopes.CreateAsyncScope())
        {
            var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
            ids = (await scope.ServiceProvider.GetRequiredService<IGoalRepository>()
                .DueAutoRulesAsync(today, ct)).Select(x => x.Id).ToList();
        }
        foreach (var id in ids)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<GoalsHandler>().ProcessAutoRuleAsync(id, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex) when (NightlyJobRetry.IsTransient(ex)) { throw; }
            catch (Exception ex)
            {
                // Opaque ID only: private account and goal details are never written to worker logs.
                logger.LogError(ex, "Goal allocation rule {RuleId} will be retried", id);
            }
        }
    }
}
