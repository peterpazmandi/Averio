using System.Globalization;
using System.Text.RegularExpressions;
using FluentValidation;
using FluentValidation.Results;

namespace Averio.Api.Mapping;

internal static partial class DecimalAmountMapper
{
    public static decimal ParseBalance(string? value, string propertyName = "BalanceAnchorAmount")
    {
        if (value is not null
            && BalancePattern().IsMatch(value)
            && decimal.TryParse(
                value,
                NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
                CultureInfo.InvariantCulture,
                out var amount))
        {
            return amount;
        }

        const string errorCode = "Validation_AccountBalanceInvalid";

        throw new ValidationException(
        [
            new ValidationFailure(propertyName, errorCode)
            {
                ErrorCode = errorCode
            }
        ]);
    }

    public static decimal ParseExpectedBalance(string? value)
    {
        if (value is not null && ExpectedBalancePattern().IsMatch(value)
            && decimal.TryParse(value, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
                CultureInfo.InvariantCulture, out var amount)) return amount;
        const string errorCode = "Validation_AccountBalanceInvalid";
        throw new ValidationException([new ValidationFailure("ExpectedBalance", errorCode) { ErrorCode = errorCode }]);
    }

    public static decimal ParseTransactionAmount(string? value)
    {
        if (value is not null
            && TransactionAmountPattern().IsMatch(value)
            && decimal.TryParse(
                value,
                NumberStyles.AllowDecimalPoint,
                CultureInfo.InvariantCulture,
                out var amount))
        {
            return amount;
        }

        const string errorCode = "Validation_TransactionAmountInvalid";

        throw new ValidationException(
        [
            new ValidationFailure("Amount", errorCode)
            {
                ErrorCode = errorCode
            }
        ]);
    }

    public static string Format(decimal amount)
    {
        return amount.ToString(
            "0.############################",
            CultureInfo.InvariantCulture);
    }

    [GeneratedRegex(@"\A(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,4})?\z")]
    private static partial Regex TransactionAmountPattern();

    [GeneratedRegex(@"\A-?(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,4})?\z")]
    private static partial Regex BalancePattern();

    // A derived balance can exceed the editable 15-digit target after many movements.
    // Up to 24 integer digits and four fractional digits remain exact in .NET decimal;
    // the correction delta has room for a carry into its 25th integer digit.
    [GeneratedRegex(@"\A-?(?:0|[1-9][0-9]{0,23})(?:\.[0-9]{1,4})?\z")]
    private static partial Regex ExpectedBalancePattern();
}
