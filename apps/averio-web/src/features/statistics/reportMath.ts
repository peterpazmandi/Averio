import { addMonths, endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import type { StatisticsCategory, StatisticsTotals } from '../../shared/api/generated';
import { subtractDecimalAmounts, sumDecimalAmounts } from '../../shared/money/decimalAmount';

export function reportEnd(month: string, today: string) {
    return month === today.slice(0, 7) ? today : format(endOfMonth(parseISO(month + '-01')), 'yyyy-MM-dd');
}
export function net(period: StatisticsTotals) {
    return subtractDecimalAmounts(period.income, period.expenses);
}
export function savingsRate(period: StatisticsTotals) {
    return Number(period.income) === 0 ? null : (Number(net(period)) / Number(period.income)) * 100;
}
export function changes(current: StatisticsCategory[], previous: StatisticsCategory[]) {
    const categories = new Map([...previous, ...current].map((c) => [c.id, c]));
    const now = new Map(current.map((c) => [c.id, c.amount]));
    const then = new Map(previous.map((c) => [c.id, c.amount]));
    return [...categories.values()]
        .map((category) => ({
            category,
            delta: subtractDecimalAmounts(now.get(category.id) ?? '0', then.get(category.id) ?? '0'),
        }))
        .filter((r) => r.delta !== '0')
        .sort((a, b) => Math.abs(Number(b.delta)) - Math.abs(Number(a.delta)));
}
export function baselineMonths(to: string) {
    const end = parseISO(to);
    const partial = end.getDate() < endOfMonth(end).getDate();
    return Array.from({ length: 6 }, (_, index) => {
        const from = addMonths(startOfMonth(end), index - 6);
        const last = endOfMonth(from);
        if (partial) last.setDate(Math.min(end.getDate(), last.getDate()));
        return { from: format(from, 'yyyy-MM-dd'), to: format(last, 'yyyy-MM-dd') };
    });
}
export function projectedBalances(
    start: string,
    days: string[],
    entries: { day: string; amount: string }[],
    estimatedDaily: string,
) {
    let balance = start;
    const daily = new Map<string, string[]>();
    for (const entry of entries) {
        const day = days[0] && entry.day < days[0] ? days[0] : entry.day;
        daily.set(day, [...(daily.get(day) ?? []), entry.amount]);
    }
    return days.map((day) => {
        balance = subtractDecimalAmounts(sumDecimalAmounts([balance, ...(daily.get(day) ?? [])]), estimatedDaily);
        return { day, balance };
    });
}
