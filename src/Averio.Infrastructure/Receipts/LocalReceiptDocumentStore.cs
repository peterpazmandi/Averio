using System.Text.RegularExpressions;
using Averio.Application.Receipts;
using Microsoft.Extensions.Options;

namespace Averio.Infrastructure.Receipts;

/// <summary>Development-only document store. Object keys are the same
/// server-generated keys used by S3; no user-supplied filenames are accepted.</summary>
public sealed class LocalReceiptDocumentStore(IOptions<ReceiptStorageOptions> options) : IReceiptDocumentStore
{
    private static readonly Regex KeyPattern = new(
        @"\A(?:receipt-drafts|receipt-images)/[0-9a-f]{32}/[0-9a-f]{32}/[0-9a-f]{32}\.jpg\z",
        RegexOptions.CultureInvariant | RegexOptions.NonBacktracking);
    private string Root => Path.GetFullPath(options.Value.LocalDirectory);

    private string Resolve(string key)
    {
        if (!Path.IsPathFullyQualified(options.Value.LocalDirectory) || !KeyPattern.IsMatch(key))
            throw new ArgumentException("Invalid development receipt storage path.");
        var path = Path.Combine(Root, key.Replace('/', Path.DirectorySeparatorChar));
        for (DirectoryInfo? directory = new(Path.GetDirectoryName(path)!); directory is not null; directory = directory.Parent)
            if (directory.Exists && (directory.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Receipt storage cannot follow directory links.");
        if (File.Exists(path) && (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("Receipt storage cannot follow file links.");
        return path;
    }

    public async Task PutAsync(string key, byte[] jpeg, CancellationToken ct)
    {
        if (jpeg.Length == 0 || jpeg.Length > ReceiptOptions.MaxUploadBytes)
            throw new ReceiptExtractionException("document_invalid", false);
        var path = Resolve(key);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, FileOptions.Asynchronous))
                await stream.WriteAsync(jpeg, ct);
            ct.ThrowIfCancellationRequested();
            File.Move(temporary, path, overwrite: true);
        }
        finally { File.Delete(temporary); }
    }

    public async Task<byte[]> GetAsync(string key, CancellationToken ct)
    {
        await using var stream = new FileStream(Resolve(key), FileMode.Open, FileAccess.Read, FileShare.Read, 81920, FileOptions.Asynchronous);
        if (stream.Length is <= 0 or > ReceiptOptions.MaxUploadBytes)
            throw new ReceiptExtractionException("document_invalid", false);
        using var output = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await stream.ReadAsync(buffer, ct)) > 0)
        {
            if (output.Length + read > ReceiptOptions.MaxUploadBytes) throw new ReceiptExtractionException("document_invalid", false);
            await output.WriteAsync(buffer.AsMemory(0, read), ct);
        }
        return output.ToArray();
    }

    public Task DeleteAsync(string key, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        try { File.Delete(Resolve(key)); }
        catch (DirectoryNotFoundException) { }
        return Task.CompletedTask;
    }
}
