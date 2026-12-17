using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Averio.Infrastructure.Billing;

public static class StripeSignature
{
    public static bool Verify(byte[] body, string header, string secret, DateTimeOffset now)
    {
        if (string.IsNullOrEmpty(secret) || string.IsNullOrEmpty(header) || header.Length > 2048) return false;
        var parts = header.Split(',').Select(x => x.Trim().Split('=', 2)).Where(x => x.Length == 2).ToArray();
        var timestamps = parts.Where(x => x[0] == "t").ToArray();
        if (timestamps.Length != 1 || !long.TryParse(timestamps[0][1], NumberStyles.None, CultureInfo.InvariantCulture, out var seconds)
            || Math.Abs((decimal)now.ToUnixTimeSeconds() - seconds) > 300) return false;
        var prefix = Encoding.UTF8.GetBytes(timestamps[0][1] + ".");
        var signed = new byte[prefix.Length + body.Length];
        prefix.CopyTo(signed, 0); body.CopyTo(signed, prefix.Length);
        var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), signed);
        foreach (var signature in parts.Where(x => x[0] == "v1"))
        {
            try
            {
                if (CryptographicOperations.FixedTimeEquals(expected, Convert.FromHexString(signature[1]))) return true;
            }
            catch (FormatException) { }
        }
        return false;
    }
}
