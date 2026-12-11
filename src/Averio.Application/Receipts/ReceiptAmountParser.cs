using System.Globalization;
using System.Text.RegularExpressions;

namespace Averio.Application.Receipts;

// Provider observations only. Never use this permissive reader for posted API money.
internal static class ReceiptAmountParser
{
    public static bool TryParse(string text, string? currency, out decimal amount, out bool normalized)
    {
        amount = 0;
        var value = text.Trim().Replace('\u00a0', ' ').Replace('\u202f', ' ').Replace('\u2212', '-');
        normalized = value != text;
        // Strip only a known, matching currency at the boundary, never arbitrary text.
        var affixes = currency switch {
            "HUF" => new[] { "HUF", "Ft.", "Ft" }, "EUR" => new[] { "EUR", "€" },
            "USD" => new[] { "USD", "$" }, _ => Array.Empty<string>()
        };
        foreach (var affix in affixes)
        {
            if (value.EndsWith(affix, StringComparison.OrdinalIgnoreCase))
            { value = value[..^affix.Length].Trim(); normalized = true; break; }
            if (value.StartsWith(affix, StringComparison.OrdinalIgnoreCase))
            { value = value[affix.Length..].Trim(); normalized = true; break; }
        }
        var sign = "";
        if (value.StartsWith('-') || value.StartsWith('+')) { sign = value[..1]; value = value[1..]; }
        string canonical;
        if (Matches(value, @"^[0-9]+(?:\.[0-9]+)?$")) canonical = value;
        else if (Matches(value, @"^[0-9]+,[0-9]{1,2}$"))
        { canonical = value.Replace(',', '.'); normalized = true; }
        else if (Matches(value, @"^[0-9]{1,3}(?: [0-9]{3})+(?:[.,][0-9]{1,2})?$"))
        { canonical = value.Replace(" ", "").Replace(',', '.'); normalized = true; }
        else if (Matches(value, @"^[0-9]{1,3}(?:\.[0-9]{3})+,[0-9]{1,2}$"))
        { canonical = value.Replace(".", "").Replace(',', '.'); normalized = true; }
        else if (Matches(value, @"^[0-9]{1,3}(?:,[0-9]{3})+\.[0-9]{1,2}$"))
        { canonical = value.Replace(",", ""); normalized = true; }
        else return false; // e.g. 1,234 is ambiguous; never silently multiply by 1000.
        var point = canonical.IndexOf('.');
        // Check the source digits before decimal parsing can round to its scale.
        if (point >= 0 && canonical[(point + 1)..].Length > 2
            && canonical[(point + 3)..].Any(digit => digit != '0')) return false;
        return decimal.TryParse(sign + canonical, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture, out amount);
    }

    private static bool Matches(string value, string pattern)
        => Regex.IsMatch(value, pattern, RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(50));
}
