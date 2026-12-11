using Averio.Application.Receipts;

internal static class ReceiptAmountChecks
{
    public static void Run()
    {
        var fixture = new ReceiptDraft("Synthetic shop", "2026-12-11", "HUF", "40705",
            [new("Synthetic item", "40705", "Item")], []);
        var cases = new[] {
            ("40 705,00 Ft", "HUF", "40705.00"), ("40\u00a0705,00 HUF", "HUF", "40705.00"),
            ("40\u202f705.00 Ft.", "HUF", "40705.00"), (" 40705.00 ", "HUF", "40705.00"),
            ("1.234,56 EUR", "EUR", "1234.56"), ("€1.234,56", "EUR", "1234.56"),
            ("1,234.56 USD", "USD", "1234.56"), ("$1,234.56", "USD", "1234.56"),
            ("1234,56", "EUR", "1234.56"), ("-500,00", "HUF", "-500.00"),
            ("\u2212500,00 Ft", "HUF", "-500.00"), ("1 234 567,89", "EUR", "1234567.89"),
        };
        foreach (var (text, currency, expected) in cases)
        {
            var result = ReceiptDraftValidation.Validate(fixture with { Currency = currency, Total = text,
                Lines = [new("Synthetic item", text, expected.StartsWith('-') ? "Discount" : "Item")] });
            Check(result.Total == expected && result.Lines[0].Amount == expected, "Safe localized amounts normalize exactly");
            Check(result.Warnings.Contains("amount_format_normalized"), "Normalization is observable without logging amounts");
        }
        foreach (var text in new[] { "1,234", "1.234", "1e3", "9 + 1", "unknown", "", "1 23", "12,34.56", "1.234,567",
            "1.00000000000000000000000000001", "10 USD", "123 EUR trailing", "--10" })
        {
            var result = ReceiptDraftValidation.Validate(fixture with { Total = text,
                Lines = [new("Unclear price", text, "Item"), new("Readable price", "100", "Item")] });
            Check(result.Total is null && result.Lines[0].Amount is null && result.Lines[1].Amount == "100.00",
                "Uncertain amount remains missing without discarding readable observations");
            Check(result.Warnings.Contains("total_needs_review") && result.Warnings.Contains("items_incomplete")
                && result.Warnings.Count(code => code == "amount_format_needs_review") == 1, "Review warnings are explicit and deduplicated");
        }
        var noGuess = ReceiptDraftValidation.Validate(fixture with { Total = "unknown" });
        Check(noGuess.Total is null, "A matching item sum must never manufacture the printed total");
        var mismatch = ReceiptDraftValidation.Validate(fixture with { Total = "40 705,00 Ft", Lines = [new("Item", "100,00", "Item")] });
        Check(mismatch.Warnings.Contains("items_total_mismatch"), "Normalization cannot bypass reconciliation");
        foreach (var text in new[] { "1000000000000", "-1000000000000", "-79228162514264337593543950335", new string('1', 65) })
        {
            try { ReceiptDraftValidation.Validate(fixture with { Total = text }); }
            catch (ReceiptExtractionException) { continue; }
            throw new Exception("Bounds must remain enforced.");
        }
        Console.WriteLine("PASS receipt localized amount recovery, ambiguous-value review, exact precision and reconciliation");
    }

    private static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
}
