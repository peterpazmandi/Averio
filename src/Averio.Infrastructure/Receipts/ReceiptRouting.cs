using System.Text.RegularExpressions;

namespace Averio.Infrastructure.Receipts;

public sealed class ReceiptRouting
{
    public ReceiptExtractionSettings Extraction { get; set; } = new();
    public ReceiptModelSettings OpenAI { get; set; } = new() { Model = "gpt-5.4-mini" };
    public GeminiReceiptOptions Gemini { get; set; } = new() { Model = "gemini-3.5-flash-lite" };

    public bool Valid()
    {
        var settings = Extraction;
        return OpenAI.ImageDetail is "original" or "high" or "auto"
            && Gemini.MediaResolution is "MEDIA_RESOLUTION_ULTRA_HIGH" or "MEDIA_RESOLUTION_HIGH" or "auto"
            && ValidProvider(settings.PrimaryProvider)
            && (string.IsNullOrEmpty(settings.FallbackProvider)
                || settings.FallbackProvider != settings.PrimaryProvider && ValidProvider(settings.FallbackProvider))
            && settings.PrimarySeconds is >= 5 and <= 50
            && settings.VerificationSeconds is >= 5 and <= 50
            && settings.FailoverSeconds is >= 5 and <= 50;
    }

    private bool ValidProvider(string name)
    {
        if (name is not ("OpenAI" or "Gemini")) return false;
        var provider = name == "OpenAI" ? OpenAI : Gemini;
        var second = name == "OpenAI" ? OpenAI.VerificationModel : Gemini.FallbackModel;
        return provider.ApiKey.Length is > 0 and <= 512 && provider.ApiKey.All(c => c is >= '!' and <= '~')
            && ValidModel(provider.Model) && (string.IsNullOrWhiteSpace(second) || ValidModel(second))
            && provider.Rates.All(rate => ValidModel(rate.Key)
                && rate.Value.Input is >= 0 and <= 10000 && rate.Value.Output is >= 0 and <= 10000);
    }

    private static bool ValidModel(string model) => !string.IsNullOrEmpty(model)
        && Regex.IsMatch(model, @"\A[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}\z");
}

public sealed class ReceiptExtractionSettings
{
    public string PrimaryProvider { get; set; } = "Gemini";
    public string? FallbackProvider { get; set; }
    public bool TranscriptionFirst { get; set; } = true;
    public bool EnrichmentEnabled { get; set; } = true;
    public bool VerificationEnabled { get; set; } = true;
    public int PrimarySeconds { get; set; } = 50;
    public int VerificationSeconds { get; set; } = 40;
    public int FailoverSeconds { get; set; } = 35;
}

public class ReceiptModelSettings
{
    public string ImageDetail { get; set; } = "original";
    public string ApiKey { get; set; } = "";
    public string Model { get; set; } = "";
    public string? VerificationModel { get; set; }
    public Dictionary<string, ReceiptTokenRate> Rates { get; set; } = new();
}

public sealed class ReceiptTokenRate
{
    public decimal Input { get; set; } = -1;
    public decimal Output { get; set; } = -1;
}
