using System.Globalization;
using System.Text;
namespace Averio.Application.Receipts;

public static class ReceiptDraftValidation
{
    private static readonly string[] Kinds = ["Item", "Discount", "Deposit", "Tax", "Subtotal", "Payment", "Other"];
    public static ReceiptDraft Validate(ReceiptDraft draft)
    {
        if (draft is null) throw Invalid("draft_null");
        if (draft.Merchant?.Length > 200) throw Invalid("merchant_too_long");
        if (draft.Lines is null) throw Invalid("lines_null");
        if (draft.Lines.Length > 300) throw Invalid("line_count_exceeded");
        for (var index = 0; index < draft.Lines.Length; index++)
        {
            var line = draft.Lines[index];
            if (line is null) throw Invalid("line_null");
            if (string.IsNullOrWhiteSpace(line.Description)) throw Invalid("line_description_empty");
            if (line.Description.Length > 500) throw Invalid("line_description_too_long");
            if (!Kinds.Contains(line.Kind)) throw Invalid("line_kind_unsupported");
        }
        if (draft.Total is null && draft.Lines.Length == 0) throw new ReceiptExtractionException("receipt_not_found", false);
        var warnings = new List<string>();
        string? date = draft.Date;
        if (date is not null && !DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out _)) { date = null; warnings.Add("date_uncertain"); }
        if (date is null) warnings.Add("date_missing");
        var currency = draft.Currency?.ToUpperInvariant();
        if (currency is not null && (currency.Length != 3 || currency.Any(c => c < 'A' || c > 'Z')))
            throw Invalid("currency_format_invalid");
        if (currency is not "EUR" and not "USD" and not "HUF") warnings.Add("currency_needs_review");
        var total = Amount(draft.Total, "total_amount", currency, warnings);
        if (total is null && draft.Lines.Length == 0) throw new ReceiptExtractionException("receipt_not_found", false);
        if (total is null || total <= 0) warnings.Add("total_needs_review");
        var lines = draft.Lines.Select(x => x with {
            Kind = IsPositiveCheckoutCharge(x) ? "Item" : x.Kind,
            PriceCheck = null, SuggestedAmount = null,
            Amount = Format(Amount(x.Amount, "line_amount", currency, warnings)),
            // Optional AI wording is a suggestion, never a replacement for source evidence.
            SuggestedDescription = (x.Kind == "Item" || IsPositiveCheckoutCharge(x)) && !string.IsNullOrWhiteSpace(x.SuggestedDescription)
                && x.SuggestedDescription.Trim().Length <= 160
                ? x.SuggestedDescription.Trim() : null
        }).ToArray();
        ReceiptReconciliation.Check(lines, warnings, currency);
        if (lines.Length == 0 || lines.Any(x => x.Amount is null)) warnings.Add("items_incomplete");
        // Diagnostic only: never redistribute a discrepancy or shift prices between
        // rows. Even a matching sum cannot establish that each pairing is correct.
        var purchases = lines.Where(x => x.Kind is "Item" or "Deposit" or "Discount").ToArray();
        if (total > 0 && purchases.Length > 0 && purchases.All(x => x.Amount is not null)
            && purchases.Sum(x => Amount(x.Amount, "line_amount")!.Value) != total)
            warnings.Add("items_total_mismatch");
        // Keep discounts, taxes and payments as evidence, not additional ledger items.
        if (draft.VerificationIncomplete) warnings.Add("verification_incomplete");
        warnings.Add("review_required");
        return new(draft.Merchant?.Trim(), date, currency, Format(total), lines, warnings.Distinct().ToArray());
    }
    private static bool IsPositiveCheckoutCharge(ReceiptLine line)
    {
        if (line.Kind != "Other" || line.Amount is null || !ReceiptAmountParser.TryParse(line.Amount, null, out var amount, out _) || amount <= 0)
            return false;
        var words = string.Concat(line.Description.Normalize(NormalizationForm.FormD)
            .Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark))
            .ToUpperInvariant();
        return words.Contains("MINIMUM KOSAR") || words.Contains("MINIM KOSAR")
            || words.Contains("KISZALLITASI DIJ") || words.Contains("SZALLITASI DIJ")
            || words.Contains("SZOLGALTATASI DIJ") || words.Contains("MIN BASKET")
            || words.Contains("DELIVERY FEE") || words.Contains("SERVICE FEE")
            || words.Contains("SHIPPING FEE");
    }
    private static decimal? Amount(string? text, string field, string? currency = null, List<string>? warnings = null)
    {
        if (text is null) return null;
        if (text.Length > 64) throw Invalid($"{field}_text_too_long");
        if (!ReceiptAmountParser.TryParse(text, currency, out var amount, out var normalized))
        {
            // A malformed observation must not discard all other readable rows.
            // Never guess or derive its amount; review/posting requires correction.
            warnings?.Add("amount_format_needs_review");
            return null;
        }
        if (normalized) warnings?.Add("amount_format_normalized");
        if (amount < -999999999999.99m || amount > 999999999999.99m) throw Invalid($"{field}_out_of_range");
        if (decimal.Round(amount, 2) != amount) throw Invalid($"{field}_precision_exceeded");
        return amount;
    }
    private static string? Format(decimal? amount) => amount?.ToString("0.00", CultureInfo.InvariantCulture);
    private static ReceiptExtractionException Invalid(string reason) => new("invalid_extraction", false, reason);
}
