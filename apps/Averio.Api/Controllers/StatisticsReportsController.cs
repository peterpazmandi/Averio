using Averio.Api.Mapping;
using Averio.Application.Statistics.Reports;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace Averio.Api.Controllers;

public sealed record SavingsTargetRequest(string? Target, string Version)
{
    private DateOnly? _targetDate;
    public DateOnly? TargetDate
    {
        get => _targetDate;
        init { _targetDate = value; TargetDateSpecified = true; }
    }
    [System.Text.Json.Serialization.JsonIgnore]
    public bool TargetDateSpecified { get; private set; }
}
public sealed record GoalContributionRequest(string Version);

[Authorize, ApiController, Route("api/v1/households/{householdId:guid}/statistics")]
public sealed class StatisticsReportsController(StatisticsReports reports) : ControllerBase
{
    [HttpGet("overview")]
    public Task<StatisticsOverview> Overview(Guid householdId, [FromQuery, BindRequired] DateOnly to, [FromQuery] string currency,
        [FromQuery] bool personal, CancellationToken ct) => reports.OverviewAsync(householdId, currency, personal, to, ct);

    [HttpGet("review")]
    public Task<StatisticsReview> Review(Guid householdId, [FromQuery, BindRequired] DateOnly to, [FromQuery] string currency,
        [FromQuery] bool personal, CancellationToken ct) => reports.ReviewAsync(householdId, currency, personal, to, ct);

    [HttpGet("comparison")]
    public Task<StatisticsTotals> Comparison(Guid householdId, [FromQuery, BindRequired] DateOnly from, [FromQuery, BindRequired] DateOnly to,
        [FromQuery] string currency, [FromQuery] bool personal, CancellationToken ct) => reports.CompareAsync(householdId, currency, personal, from, to, ct);

    [HttpGet("forecast")]
    public Task<List<ForecastAccount>> Forecast(Guid householdId, [FromQuery, BindRequired] DateOnly asOf, [FromQuery] int days,
        [FromQuery] string currency, [FromQuery] bool personal, CancellationToken ct) => reports.ForecastAsync(householdId, currency, personal, asOf, days, ct);

    [HttpGet("categories/{categoryId:guid}/entries")]
    public Task<List<StatisticsEntry>> Entries(Guid householdId, Guid categoryId, [FromQuery, BindRequired] DateOnly from, [FromQuery, BindRequired] DateOnly to,
        [FromQuery] string currency, [FromQuery] bool personal, [FromQuery] int offset, CancellationToken ct)
        => reports.EntriesAsync(householdId, currency, personal, categoryId, from, to, offset, ct);

    [HttpPut("review-reminder")]
    public async Task<IActionResult> Reminder(Guid householdId, [FromQuery, BindRequired] bool enabled, CancellationToken ct)
    {
        await reports.SetReminderAsync(householdId, enabled, ct);
        return NoContent();
    }

    [HttpPut("goals/{accountId:guid}")]
    public async Task<IActionResult> SetGoal(Guid householdId, Guid accountId, SavingsTargetRequest request, CancellationToken ct)
    {
        if (!DateTimeOffset.TryParse(request.Version, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.RoundtripKind, out var version)) return BadRequest();
        await reports.SetGoalAsync(householdId, accountId,
            request.Target is null ? null : DecimalAmountMapper.ParseTransactionAmount(request.Target), version, ct,
            request.TargetDate, request.TargetDateSpecified);
        return NoContent();
    }

    [HttpGet("goals")]
    public Task<List<StatisticsGoal>> Goals(Guid householdId, [FromQuery] string currency,
        [FromQuery] bool personal, [FromQuery, BindRequired] DateOnly to, CancellationToken ct)
        => reports.GoalsAsync(householdId, currency, personal, to, ct);

    [HttpPut("goals/{accountId:guid}/contributions/{transferId:guid}")]
    public async Task<IActionResult> LinkContribution(Guid householdId, Guid accountId, Guid transferId,
        GoalContributionRequest request, CancellationToken ct)
    {
        if (!DateTimeOffset.TryParse(request.Version, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.RoundtripKind, out var version)) return BadRequest();
        await reports.SetContributionAsync(householdId, accountId, transferId, version, true, ct);
        return NoContent();
    }

    [HttpDelete("goals/{accountId:guid}/contributions/{transferId:guid}")]
    public async Task<IActionResult> UnlinkContribution(Guid householdId, Guid accountId, Guid transferId,
        [FromQuery, BindRequired] string version, CancellationToken ct)
    {
        if (!DateTimeOffset.TryParse(version, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.RoundtripKind, out var parsed)) return BadRequest();
        await reports.SetContributionAsync(householdId, accountId, transferId, parsed, false, ct);
        return NoContent();
    }
}
