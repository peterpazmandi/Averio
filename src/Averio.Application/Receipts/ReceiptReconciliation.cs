using System.Globalization;

namespace Averio.Application.Receipts;

public static class ReceiptReconciliation
{
    public static bool Suspicious(ReceiptDraft draft) => draft.Warnings.Any(x => x is
        "price_check" or "subtotal_mismatch" or "items_total_mismatch" or "items_incomplete" or "total_needs_review");

    private static decimal? Read(string? value, int scale = 2)
        => value?.Length <= 32 && decimal.TryParse(value?.Replace(',', '.'), NumberStyles.AllowDecimalPoint |
            NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var n)
            && decimal.Round(n, scale) == n && Math.Abs(n) <= 999999999999.99m ? n : null;

    // Both drafts have already been validated. A reread can restore an omitted
    // item or fix a run of shifted prices, but may not discard an existing row.
    public static bool RecoversProductRows(ReceiptDraft first, ReceiptDraft second)
    {
        if (!first.Warnings.Contains("items_total_mismatch") || Suspicious(second)
            || first.Total is null || first.Total != second.Total || first.Currency != second.Currency
            || first.Merchant != second.Merchant || first.Date != second.Date) return false;

        static string Label(ReceiptLine line) => string.Concat(line.Description.Where(char.IsLetterOrDigit)).ToUpperInvariant();
        static bool Product(ReceiptLine line) => line.Kind == "Item";
        bool Extended(ReceiptLine line) => Read(line.Quantity, 4) is decimal q
            && Read(line.UnitPrice, 4) is decimal unit && Read(line.Amount) is decimal amount
            && Extension(q, unit, first.Currency, amount) == amount;
        static IEnumerable<(string, string, string?)> Evidence(ReceiptDraft draft) => draft.Lines
            .Where(l => l.Kind is not ("Item" or "Subtotal")).Select(l => (l.Kind, Label(l), l.Amount));
        static string?[] Subtotals(ReceiptDraft draft) => draft.Lines.Where(l => l.Kind == "Subtotal")
            .Select(l => l.Amount).ToArray();

        var subtotals = Subtotals(second);
        if (subtotals.Length != 1 || Read(subtotals[0]) is not > 0
            || Subtotals(first) is { Length: > 0 } observed && !observed.SequenceEqual(subtotals)
            || !Evidence(first).SequenceEqual(Evidence(second))) return false;
        var before = first.Lines.Where(Product).ToArray();
        var after = second.Lines.Where(Product).ToArray();
        if (before.Length < 3 || after.Length < before.Length || after.Length > before.Length + 1
            || after.Any(l => Read(l.Amount) is not > 0)
            || second.Lines.SkipWhile(l => l.Kind != "Subtotal").Any(Product)) return false;

        // Only accept a unique ordered alignment. Each changed price must be
        // supported by an adjacent printed amount or an exact multiplication.
        var matches = 0;
        var extra = after.Length > before.Length;
        for (var skip = extra ? 0 : -1; skip < (extra ? after.Length : 0); skip++)
        {
            var valid = true;
            var anchors = 0;
            for (var i = 0; i < before.Length; i++)
            {
                var old = before[i];
                var j = extra && i >= skip ? i + 1 : i;
                var row = after[j];
                if (Label(old) != Label(row) || Label(row).Length == 0
                    || Extended(old) && (old.Quantity != row.Quantity || old.UnitPrice != row.UnitPrice))
                { valid = false; break; }
                if (row.Amount == old.Amount || Extended(row)) { anchors++; continue; }
                if (j > 0 && after[j-1].Amount == old.Amount || j+1 < after.Length && after[j+1].Amount == old.Amount)
                    continue;
                valid = false;
                break;
            }
            if (valid && anchors >= 2 && ++matches > 1) return false;
        }
        return matches == 1;
    }

    // A Hungarian DB quantity uses a decimal comma even for whole pieces
    // (3,000 DB = 3). Only prices can have thousands grouping or currency.
    private static decimal? ReadQuantity(string? text, string? currency)
    {
        if (text == null || text.Length > 64) return null;
        var value = text.Trim();
        if (currency == "HUF" && value.EndsWith("DB", StringComparison.OrdinalIgnoreCase))
            value = value[..^2].TrimEnd();
        return Read(value, 4);
    }

    private static decimal? ReadUnitPrice(string? text, string? currency)
    {
        if (text == null || text.Length > 64) return null;
        var value = text.Trim();
        if (currency == "HUF" && value.EndsWith("DB", StringComparison.OrdinalIgnoreCase))
        {
            var prefix = value[..^2].TrimEnd();
            if (!prefix.EndsWith('/')) return null;
            value = prefix[..^1].TrimEnd();
        }
        // Keep support for four-place decimal unit prices. Fall back to the
        // existing validated currency parser for grouped or suffixed amounts.
        return Read(value, 4) ?? (ReceiptAmountParser.TryParse(value, currency, out var amount, out _)
            && amount is >= 0 and <= 999999999999.99m ? amount : null);
    }

    // HUF weight labels on whole-forint receipts extend to the nearest forint.
    // Preserve explicit fractional prices and piece quantities.
    public static decimal Extension(decimal quantity, decimal unit, string? currency, decimal? printed)
    {
        var raw = quantity * unit;
        return currency == "HUF" && quantity % 1 != 0 && printed is { } amount && amount % 1 == 0
            ? decimal.Round(raw, 0, MidpointRounding.AwayFromZero) : raw;
    }

    internal static void Check(ReceiptLine[] lines, List<string> warnings, string? currency)
    {
        decimal? running = 0;
        var products = new List<int>();
        for (var i = 0; i < lines.Length; i++)
        {
            var line = lines[i];
            if (line.Kind == "Item")
            {
                var label = string.Concat(line.Description.Where(char.IsLetter)).ToUpperInvariant();
                if (label is "SUBTOTAL" or "ZWISCHENSUMME" or "RÉSZÖSSZEG" or "RESZOSSZEG"
                    or "RÉSZÖSSZESEN" or "RESZOSSZESEN")
                    line = line with { Kind = "Subtotal", SuggestedDescription = null, SuggestedCategoryId = null };
            }
            var amount = Read(line.Amount);
            var quantity = ReadQuantity(line.Quantity, currency);
            var unit = ReadUnitPrice(line.UnitPrice, currency);
            lines[i] = line with {
                Quantity = quantity > 0 ? quantity.Value.ToString("0.####", CultureInfo.InvariantCulture) : null,
                UnitPrice = unit >= 0 ? unit.Value.ToString("0.00##", CultureInfo.InvariantCulture) : null
            };
            if (line.Kind == "Subtotal" && amount.HasValue && running.HasValue && amount != running)
                warnings.Add("subtotal_mismatch");
            if (line.Kind is not ("Item" or "Deposit" or "Discount")) continue;
            if (line.Kind != "Discount")
            {
                products.Add(i);
                if (running > 0 && amount == running && products.Count >= 4)
                    lines[i] = lines[i] with { PriceCheck = "possibleSubtotal" };
                if (quantity > 0 && unit >= 0)
                {
                    var expected = Extension(quantity.Value, unit.Value, currency, amount);
                    if (expected != amount && decimal.Round(expected, 2) == expected && expected <= 999999999999.99m)
                        lines[i] = lines[i] with { PriceCheck = "quantityMismatch",
                            SuggestedAmount = expected.ToString("0.00", CultureInfo.InvariantCulture) };
                }
            }
            running += amount;
        }
        // A whole repeated sequence is worth checking. Repeated individual products are common.
        for (var start = 0; start + 5 < products.Count; start++)
        {
            for (var next = start + 3; next + 2 < products.Count; next++)
            {
                var length = 0;
                while (start + length < next && next + length < products.Count)
                {
                    var a = lines[products[start + length]];
                    var b = lines[products[next + length]];
                    if (a.Amount is null || a.Amount != b.Amount || a.Description != b.Description || a.Kind != b.Kind) break;
                    length++;
                }
                if (length < 3 || lines[products[start]].Description == lines[products[start+1]].Description
                    && lines[products[start]].Description == lines[products[start+2]].Description) continue;
                foreach (var index in products.GetRange(next, length))
                    if (lines[index].PriceCheck is null) lines[index] = lines[index] with { PriceCheck = "repeatedBlock" };
            }
        }
        for (var i = 0; i < products.Count; i++)
        {
            var index = products[i];
            if (lines[index].SuggestedAmount is not { } expected) continue;
            foreach (var adjacent in new[] { i - 1, i + 1 })
                if (adjacent >= 0 && adjacent < products.Count && lines[products[adjacent]].Amount == expected)
                    lines[index] = lines[index] with { PriceCheck = "shiftedPrice" };
        }
        if (lines.Any(l => l.PriceCheck != null)) warnings.Add("price_check");
    }
}
