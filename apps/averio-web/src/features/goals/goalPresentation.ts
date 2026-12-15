import { formatDecimalAmount, fromScaledDecimal, toScaledDecimal } from '../../shared/money/decimalAmount';

/** Round display values only. Allocation and purchase requests retain their exact amounts. */
export function formatGoalAmount(value: string, currency: string, language: string): string {
    const scaled = toScaledDecimal(value);
    const absolute = scaled < 0n ? -scaled : scaled;
    const unit = currency === 'HUF' ? 10_000n : 100n;
    const rounded = ((absolute + unit / 2n) / unit) * unit * (scaled < 0n ? -1n : 1n);
    if (currency === 'HUF') {
        return new Intl.NumberFormat(language, {
            style: 'currency', currency, maximumFractionDigits: 0,
        }).format(rounded / 10_000n);
    }
    return formatDecimalAmount(fromScaledDecimal(rounded), currency, language);
}

export function formatGoalMonth(value: string, language: string): string {
    return new Intl.DateTimeFormat(language, {
        year: 'numeric', month: 'long', timeZone: 'UTC',
    }).format(new Date(value + 'T00:00:00Z'));
}
