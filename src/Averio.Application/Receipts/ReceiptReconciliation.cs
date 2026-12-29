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

    internal static void Check(ReceiptLine[] lines, List<string> warnings)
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
            var quantity = Read(line.Quantity, 4);
            var unit = Read(line.UnitPrice, 4);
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
                    var expected = quantity.Value * unit.Value;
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
