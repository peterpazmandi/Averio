using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Averio.Application.Receipts;

namespace Averio.Infrastructure.Receipts;

// Parse evidence only between the sales header and the payable total. A new
// layout must not accidentally turn a loyalty balance or card slip into items.
internal static class PhysicalReceipt
{
    private static Regex Pattern(string pattern) => new(pattern,
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking);
    private const string Money = @"-?(?:[0-9]{1,3}(?: [0-9]{3}){1,3}|[0-9]{1,12})(?:[.,][0-9]{1,2})?";
    private static readonly Regex Price = Pattern(@"^(.+?)\s+(" + Money + @")e?(?:\s+e?[A-E]00|\s*(?:Ft|HUF))?$");
    private static readonly Regex Multiple = Pattern(
        @"^(?:EAN:\s*[0-9]{8,14}\s+)?([0-9]{1,6}(?:[.,][0-9]{1,4})?)\s*(DB|KG|PCS|STK)\s*[*x×]\s*(" +
        Money + @")\s*(?:Ft|HUF)?(?:\s*/\s*(?:KG|DB|PCS|STK|\[\??\]))?$");
    private static readonly Regex Date = Pattern(@"\b(20[0-9]{2})[./-]\s*([01][0-9])[./-]\s*([0-3][0-9])\b");
    private static readonly Regex Summary = Pattern(@"^(RESZ[\s-]*OSSZ(?:EG|ESEN)|SUBTOTAL|ZWISCHENSUMME|OSSZESEN|TOTAL|SUMME|GESAMT)\s*:?\s*(" + Money + @")\s*(FT|HUF)?$");
    private static readonly Regex Deposit = Pattern(@"\b(VISSZAV|BETETDIJ|BETDIJ|BETTDJ|BETDJ|PFAND|DEPOSIT)\b");
    private static readonly Regex Tax = Pattern(@"\s+e?[A-E]00$");
    private static readonly Regex Currency = Pattern(@"\b(FT|HUF)\b");

    private static string Fold(string s) => string.Concat(s.Normalize(NormalizationForm.FormD)
        .Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)).ToUpperInvariant();
    private static string Number(string s) => s.Replace(" ", "").Replace(',', '.');

    internal static ReceiptDraft? Parse(string text)
    {
        if (text.Length > 96000) return null;
        var rows = text.Replace('\u00a0', ' ').Replace('\u202f', ' ').Replace('−', '-')
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (rows.Length is < 3 or > 1200 || rows.Any(r => r.Length > 512)) return null;
        var header = Array.FindIndex(rows, r => Fold(r.Trim('-', ' ', '=', '*')) is "NYUGTA" or "RECEIPT" or "KASSENBON");
        if (header < 1 || header > 30) return null;
        var merchant = rows.Take(header).FirstOrDefault(r => r.Any(char.IsLetter));
        if (merchant is null || merchant.Length > 200) return null;
        var dates = Date.Matches(text).Select(m => $"{m.Groups[1].Value}-{m.Groups[2].Value}-{m.Groups[3].Value}")
            .Distinct().ToArray();
        var lines = new List<ReceiptLine>();
        string? quantity = null, unit = null, total = null;
        var uncertain = false;
        var huf = false;
        foreach (var row in rows.Skip(header + 1))
        {
            if (row.All(c => c is '-' or '=' or '*' or ' ')) continue;
            var key = Fold(row);
            huf |= Currency.IsMatch(key);
            var summary = Summary.Match(key);
            if (summary.Success)
            {
                uncertain |= quantity != null;
                quantity = unit = null;
                var amount = Number(summary.Groups[2].Value);
                if (summary.Groups[1].Value is "OSSZESEN" or "TOTAL" or "SUMME" or "GESAMT")
                {
                    total = amount;
                    break;
                }
                lines.Add(new(summary.Groups[1].Value, amount, "Subtotal"));
                continue;
            }
            var multiplier = Multiple.Match(row);
            if (multiplier.Success)
            {
                uncertain |= quantity != null;
                quantity = Number(multiplier.Groups[1].Value);
                unit = Number(multiplier.Groups[3].Value);
                uncertain |= unit.StartsWith('-') || quantity.Trim('0', '.').Length == 0;
                continue;
            }
            if (key.Replace(" ", "") == "[AKCIO]") continue;
            var price = Price.Match(row);
            if (key.StartsWith("EAN:") || !price.Success || !price.Groups[1].Value.Any(char.IsLetter)
                || row.Length > 500 || (!Tax.IsMatch(row) && !Currency.IsMatch(key)))
            {
                uncertain = true;
                quantity = unit = null;
                continue;
            }
            var label = price.Groups[1].Value.Trim().TrimStart('*').Trim();
            var value = Number(price.Groups[2].Value);
            var kind = value.StartsWith('-') ? "Discount" : Deposit.IsMatch(Fold(label)) ? "Deposit" : "Item";
            uncertain |= kind == "Discount" && quantity != null;
            lines.Add(new(label, value, kind, Quantity: quantity, UnitPrice: unit));
            quantity = unit = null;
        }
        if (!huf || total is null || lines.Count > 300 || !lines.Any(l => l.Kind is "Item" or "Deposit")) return null;
        return new(merchant, dates.Length == 1 ? dates[0] : null, "HUF", total, lines.ToArray(), [])
            { VerificationIncomplete = uncertain };
    }
}
