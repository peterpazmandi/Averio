using System.Globalization;
using Averio.Api.Mapping;
using Averio.Application.Goals;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace Averio.Api.Controllers;

public sealed record GoalRequest(string Name, string? Description, string Currency, string TargetAmount,
    DateOnly? TargetDate, bool Personal, string? Version, string? PlannedMonthlyAmount = null);
public sealed record GoalLinkRequest(string Version);
public sealed record GoalAllocationRequest(Guid AccountId, string Amount);
public sealed record GoalPurchaseRequest(string Amount, string Version, Guid? FundingAccountId = null);
public sealed record GoalMoveRequest(Guid TargetGoalId, Guid AllocationId, string Amount);
public sealed record GoalAutoRuleRequest(Guid AccountId, string Amount, int DayOfMonth);
public sealed record GoalSettlementRequest(Guid? TransferId, string? Version);

[Authorize, ApiController, Route("api/v1/households/{householdId:guid}/goals")]
public sealed class GoalsController(GoalsHandler goals) : ControllerBase
{
    [HttpGet]
    public Task<List<GoalView>> List(Guid householdId, [FromQuery, BindRequired] DateOnly today, CancellationToken ct)
        => goals.ListAsync(householdId, today, ct);

    [HttpGet("accounts")]
    public Task<List<GoalAccountAvailability>> Accounts(Guid householdId, CancellationToken ct)
        => goals.AccountAvailabilityAsync(householdId, ct);

    [HttpPost]
    public async Task<ActionResult<Guid>> Create(Guid householdId, GoalRequest request, CancellationToken ct)
    {
        if (!Valid(request)) return BadRequest();
        return await goals.CreateAsync(householdId, request.Personal, request.Name, request.Description,
            request.Currency, DecimalAmountMapper.ParseTransactionAmount(request.TargetAmount), request.TargetDate, ct,
            request.PlannedMonthlyAmount is { } planned ? DecimalAmountMapper.ParseTransactionAmount(planned) : null);
    }

    [HttpPut("{goalId:guid}")]
    public async Task<IActionResult> Update(Guid householdId, Guid goalId, GoalRequest request, CancellationToken ct)
    {
        if (!Valid(request) || !TryVersion(request.Version, out var version)) return BadRequest();
        await goals.UpdateAsync(householdId, goalId, request.Name, request.Description,
            DecimalAmountMapper.ParseTransactionAmount(request.TargetAmount), request.TargetDate, version, ct,
            request.PlannedMonthlyAmount is { } planned ? DecimalAmountMapper.ParseTransactionAmount(planned) : null);
        return NoContent();
    }

    [HttpDelete("{goalId:guid}")]
    public async Task<IActionResult> Delete(Guid householdId, Guid goalId, [FromQuery, BindRequired] string version, CancellationToken ct)
    {
        if (!TryVersion(version, out var parsed)) return BadRequest();
        await goals.DeleteAsync(householdId, goalId, parsed, ct);
        return NoContent();
    }

    [HttpPut("{goalId:guid}/contributions/{transferId:guid}")]
    public async Task<IActionResult> Link(Guid householdId, Guid goalId, Guid transferId, GoalLinkRequest request, CancellationToken ct)
    {
        if (!TryVersion(request.Version, out var version)) return BadRequest();
        await goals.SetContributionAsync(householdId, goalId, transferId, version, true, ct);
        return NoContent();
    }

    [HttpPost("{goalId:guid}/allocations")]
    public Task<Guid> Allocate(Guid householdId, Guid goalId, GoalAllocationRequest request, CancellationToken ct)
        => goals.AllocateAsync(householdId, goalId, request.AccountId,
            DecimalAmountMapper.ParseTransactionAmount(request.Amount), ct);

    [HttpDelete("{goalId:guid}/allocations/{allocationId:guid}")]
    public async Task<IActionResult> RemoveAllocation(Guid householdId, Guid goalId, Guid allocationId, CancellationToken ct)
    {
        await goals.RemoveAllocationAsync(householdId, goalId, allocationId, ct);
        return NoContent();
    }

    [HttpPost("{goalId:guid}/moves")]
    public async Task<IActionResult> Move(Guid householdId, Guid goalId, GoalMoveRequest request, CancellationToken ct)
    {
        await goals.MoveAsync(householdId, goalId, request.TargetGoalId, request.AllocationId,
            DecimalAmountMapper.ParseTransactionAmount(request.Amount), ct);
        return NoContent();
    }

    [HttpPost("{goalId:guid}/auto-rules")]
    public Task<Guid> CreateAutoRule(Guid householdId, Guid goalId, GoalAutoRuleRequest request, CancellationToken ct)
        => goals.CreateAutoRuleAsync(householdId, goalId, request.AccountId,
            DecimalAmountMapper.ParseTransactionAmount(request.Amount), request.DayOfMonth, ct);

    [HttpDelete("{goalId:guid}/auto-rules/{ruleId:guid}")]
    public async Task<IActionResult> PauseAutoRule(Guid householdId, Guid goalId, Guid ruleId, CancellationToken ct)
    {
        await goals.PauseAutoRuleAsync(householdId, goalId, ruleId, ct);
        return NoContent();
    }

    [HttpPut("{goalId:guid}/purchases/{transactionId:guid}")]
    public async Task<IActionResult> LinkPurchase(Guid householdId, Guid goalId, Guid transactionId,
        GoalPurchaseRequest request, CancellationToken ct)
    {
        if (!TryVersion(request.Version, out var version)) return BadRequest();
        await goals.LinkPurchaseAsync(householdId, goalId, transactionId,
            DecimalAmountMapper.ParseTransactionAmount(request.Amount), version, ct, request.FundingAccountId);
        return NoContent();
    }

    [HttpPut("{goalId:guid}/purchases/{transactionId:guid}/settlement")]
    public async Task<IActionResult> SetSettlement(Guid householdId, Guid goalId, Guid transactionId,
        GoalSettlementRequest request, CancellationToken ct)
    {
        if (request.TransferId is not null && !TryVersion(request.Version, out _)) return BadRequest();
        DateTimeOffset? version = request.TransferId is not null && TryVersion(request.Version, out var parsed)
            ? parsed : null;
        await goals.SetPurchaseSettlementAsync(householdId, goalId, transactionId, request.TransferId, version, ct);
        return NoContent();
    }

    [HttpDelete("{goalId:guid}/purchases/{transactionId:guid}")]
    public async Task<IActionResult> UnlinkPurchase(Guid householdId, Guid goalId, Guid transactionId, CancellationToken ct)
    {
        await goals.UnlinkPurchaseAsync(householdId, goalId, transactionId, ct);
        return NoContent();
    }

    [HttpDelete("{goalId:guid}/contributions/{transferId:guid}")]
    public async Task<IActionResult> Unlink(Guid householdId, Guid goalId, Guid transferId,
        [FromQuery, BindRequired] string version, CancellationToken ct)
    {
        if (!TryVersion(version, out var parsed)) return BadRequest();
        await goals.SetContributionAsync(householdId, goalId, transferId, parsed, false, ct);
        return NoContent();
    }

    private static bool Valid(GoalRequest request) => !string.IsNullOrWhiteSpace(request.Name)
        && request.Name.Trim().Length <= 100
        && (request.Description is null || request.Description.Trim().Length <= 500)
        && (request.TargetDate is not { } date || date != default);

    private static bool TryVersion(string? value, out DateTimeOffset version) =>
        DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out version);
}
