export function dateLocale(language: string) {
    const base = language.split('-')[0];
    return base === 'hu' ? 'hu-HU' : base === 'de' ? 'de-DE' : 'en-US';
}

function dateFormatter(language: string) {
    return new Intl.DateTimeFormat(dateLocale(language), { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' });
}

export function formatDateInput(value: string, language: string) {
    if (!value) return '';
    const date = new Date(value + 'T12:00:00Z');
    return Number.isNaN(date.getTime()) ? '' : dateFormatter(language).format(date);
}

export function dateInputPlaceholder(language: string) {
    return dateFormatter(language).formatToParts(new Date('2006-11-22T12:00:00Z'))
        .map(part => part.type === 'year' ? 'YYYY' : part.type === 'month' ? 'MM' : part.type === 'day' ? 'DD' : part.value).join('');
}

export function parseDateInput(text: string, language: string): string | null {
    const match = text.trim().match(/^(\d{1,4})[./\s-]+(\d{1,2})[./\s-]+(\d{1,4})\.?$/);
    if (!match) return null;
    const order = dateFormatter(language).formatToParts(new Date('2006-11-22T12:00:00Z'))
        .filter(part => ['year', 'month', 'day'].includes(part.type));
    const values = Object.fromEntries(order.map((part, index) => [part.type, Number(match[index + 1])]));
    if (values.year < 1000 || values.year > 9999) return null;
    const iso = String(values.year).padStart(4, '0') + '-' + String(values.month).padStart(2, '0') + '-' + String(values.day).padStart(2, '0');
    const date = new Date(iso + 'T12:00:00Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}
