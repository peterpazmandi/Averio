using System.Text.Json;
using System.Text.Json.Nodes;
using Averio.Application.Common.Exceptions;
using Averio.Domain.Receipts;

namespace Averio.Application.Receipts;

// Review state permits unfinished monetary input, but never arbitrary JSON
// shapes. Its version is independent of the optimistic concurrency revision.
internal static class ReceiptReviewValidation
{
    private static BusinessRuleException Invalid() => new("receipt_invalid", "Error_ReceiptInvalid");

    public static JsonElement Validate(JsonElement data, string? draftJson)
    {
        if (data.ValueKind != JsonValueKind.Object) throw Invalid();
        var draft = draftJson is null ? null : JsonSerializer.Deserialize<ReceiptDraft>(draftJson);
        var discountCount = draft?.Lines.Count(line => line.Kind == "Discount") ?? 0;
        var lineCount = draft?.Lines.Length ?? 0;
        var node = JsonNode.Parse(data.GetRawText()) as JsonObject ?? throw Invalid();
        if (node["schemaVersion"] is not null && (!int.TryParse(node["schemaVersion"]!.ToJsonString(), out var version) || version != 1))
            throw Invalid();
        foreach (var name in new[] { "accountId", "merchant", "note", "activityId", "occurredOn", "receiptCurrency", "reviewedTotal", "visibility" })
            Text(node, name, 2048);
        if (node["visibility"]!.GetValue<string>() is not ("Private" or "Household")) throw Invalid();
        if (node["items"] is not JsonArray items || items.Count is < 1 or > 100) throw Invalid();
        var keys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in items)
        {
            if (item is not JsonObject row) throw Invalid();
            var key = Text(row, "key", 128);
            if (key.Length == 0 || !keys.Add(key)) throw Invalid();
            foreach (var name in new[] { "description", "categoryId", "amount" }) Text(row, name, 2048);
            if (!row.ContainsKey("personalAmount")) throw Invalid();
            if (row["personalAmount"] is not null) Text(row, "personalAmount", 128);
            foreach (var name in new[] { "suggestedCategoryId", "categorySuggestionSource", "originalDescription", "originalAmount", "reviewedGrossAmount", "discountAmount", "receiptDiscountAmount", "productDiscountAmount" })
                if (row[name] is not null) Text(row, name, 2048);
            foreach (var name in new[] { "canRememberCategory", "rememberCategory", "isReceiptDeposit" })
                if (row[name] is JsonNode flag && flag.ToJsonString() is not ("true" or "false")) throw Invalid();
            if (row["receiptLineIndex"] is JsonNode line && (!int.TryParse(line.ToJsonString(), out var index) || index < 0 || index >= lineCount)) throw Invalid();
            foreach (var name in new[] { "receiptDiscountIndices", "receiptLevelDiscountIndices" })
                if (row[name] is not null)
                {
                    if (row[name] is not JsonArray indices || indices.Count > discountCount) throw Invalid();
                    var seen = new HashSet<int>();
                    foreach (var entry in indices)
                        if (!int.TryParse(entry?.ToJsonString(), out var i) || i < 0 || i >= discountCount || !seen.Add(i)) throw Invalid();
                }
        }
        if (node["selectedLabelIds"] is not JsonArray labels || labels.Count > 100) throw Invalid();
        foreach (var label in labels)
            if (label is not JsonValue v || !v.TryGetValue<string>(out var value) || !Guid.TryParse(value, out _)) throw Invalid();
        if (node["checkedItems"] is not JsonObject checkedItems || checkedItems.Count > 100
            || node["discountTargets"] is not JsonObject targets || targets.Count > discountCount
            || node["discountEligibleItems"] is not JsonObject eligible || eligible.Count > discountCount) throw Invalid();
        foreach (var pair in checkedItems.ToArray())
        {
            Text(checkedItems, pair.Key, 8192);
            if (!keys.Contains(pair.Key)) checkedItems.Remove(pair.Key);
        }
        foreach (var pair in targets.ToArray())
        {
            CheckIndex(pair.Key, discountCount);
            var target = Text(targets, pair.Key, 128);
            if (target != "" && target != "__receipt__" && !keys.Contains(target)) targets[pair.Key] = "";
        }
        foreach (var pair in eligible.ToArray())
        {
            CheckIndex(pair.Key, discountCount);
            if (pair.Value is not JsonArray entries || entries.Count > 100) throw Invalid();
            var retained = new HashSet<string>();
            foreach (var entry in entries)
            {
                if (entry is not JsonValue v || !v.TryGetValue<string>(out var key) || key is null || key.Length > 128) throw Invalid();
                if (keys.Contains(key)) retained.Add(key);
            }
            eligible[pair.Key] = new JsonArray(retained.Select(key => (JsonNode?)JsonValue.Create(key)).ToArray());
        }
        node["schemaVersion"] = 1;
        return JsonSerializer.SerializeToElement(node);
    }

    private static string Text(JsonObject node, string key, int max)
        => node[key] is JsonValue value && value.TryGetValue<string>(out var text) && text is not null && text.Length <= max
            ? text : throw Invalid();

    private static void CheckIndex(string key, int count)
    {
        if (!int.TryParse(key, out var index) || index < 0 || index >= count || key != index.ToString()) throw Invalid();
    }

    // Conservative warning, never automatic merging. Ready drafts only.
    public static bool Similar(ReceiptScan a, ReceiptScan b)
    {
        if (a.DraftJson is null || b.DraftJson is null) return false;
        var left = JsonSerializer.Deserialize<ReceiptDraft>(a.DraftJson);
        var right = JsonSerializer.Deserialize<ReceiptDraft>(b.DraftJson);
        if (left is null || right is null || string.IsNullOrWhiteSpace(left.Merchant) || string.IsNullOrWhiteSpace(left.Date)
            || string.IsNullOrWhiteSpace(left.Total) || string.IsNullOrWhiteSpace(left.Currency)
            || !string.Equals(left.Merchant.Trim(), right.Merchant?.Trim(), StringComparison.OrdinalIgnoreCase)
            || left.Date != right.Date || left.Currency != right.Currency || left.Total != right.Total) return false;
        static string[] Items(ReceiptDraft draft) => draft.Lines.Where(line => line.Kind is "Item" or "Deposit")
            .Select(line => line.Description.Trim().ToUpperInvariant() + "|" + line.Amount).OrderBy(value => value, StringComparer.Ordinal).ToArray();
        var l = Items(left); var r = Items(right);
        return l.Length >= 2 && l.SequenceEqual(r);
    }
}
