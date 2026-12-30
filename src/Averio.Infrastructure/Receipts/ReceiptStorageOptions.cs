namespace Averio.Infrastructure.Receipts;

public sealed class ReceiptStorageOptions
{
    public string Bucket { get; set; } = "";
    public string Region { get; set; } = "eu-central-1";
}
public sealed class GeminiReceiptOptions : ReceiptModelSettings
{
    public string? FallbackModel { get; set; }
}
