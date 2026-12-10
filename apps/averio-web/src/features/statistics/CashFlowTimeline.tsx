import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { addMonths, format, parseISO } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { AverioDialog } from '../../shared/components/ui/AverioDialog';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { formatDecimalAmount } from '../../shared/money/decimalAmount';
import type { StatisticsTotals } from '../../shared/api/generated';
import { reports, type ReportScope } from './reportQueries';
import { net, reportEnd } from './reportMath';
import { ReportStatus } from './ReportParts';
import { CashFlowChart } from './CashFlowChart';

type Props = {
    scope: ReportScope;
    anchorMonth: string;
    selectedMonth: string;
    today: string;
    enabled: boolean;
    current?: StatisticsTotals;
    actions?: ReactNode;
    onSelect: (month: string) => void;
    onAnchorChange: (month: string) => void;
};
const adjacentMonth = (date: string, offset: number) => format(addMonths(parseISO(date), offset), 'yyyy-MM');

export function CashFlowTimeline({ scope, anchorMonth, selectedMonth, today, enabled, current, actions, onSelect, onAnchorChange }: Props) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const [figuresOpen, setFiguresOpen] = useState(false);
    const chartRef = useRef<HTMLDivElement>(null);
    const query = useInfiniteQuery({
        queryKey: reports.timelineKey(scope, anchorMonth, today),
        initialPageParam: anchorMonth,
        enabled,
        queryFn: async ({ pageParam }) => {
            // Reuse the overview request/cache, including its scope and privacy rules.
            const overview = await cache.fetchQuery(reports.overview(scope, reportEnd(pageParam, today)));
            return pageParam <= anchorMonth
                ? overview.trend.filter((period) => period.from >= '0002-01-01')
                : [overview.current];
        },
        getPreviousPageParam: (first) => (first[0].from > '0002-01-01' ? adjacentMonth(first[0].from, -1) : undefined),
        getNextPageParam: (last) =>
            last.at(-1)!.from.slice(0, 7) < today.slice(0, 7) ? adjacentMonth(last.at(-1)!.from, 1) : undefined,
    });
    const periods = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);
    useEffect(() => {
        if (query.isSuccess && !periods.some((period) => period.from.slice(0, 7) === selectedMonth)) {
            onAnchorChange(selectedMonth);
        }
    }, [onAnchorChange, periods, query.isSuccess, selectedMonth]);
    const money = (value: string) => formatDecimalAmount(value, scope.currency, i18n.language);
    const monthName = (date: string) =>
        parseISO(date).toLocaleDateString(i18n.language, { month: 'short', year: 'numeric' });
    async function loadMonth(edge: 'start' | 'end') {
        await (edge === 'start' ? query.fetchPreviousPage() : query.fetchNextPage());
    }

    return (
        <section className="min-w-0 rounded-[17px] border-l-[3px] border-primary-500 bg-[#132b35] p-4 text-white sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 aria-label={t('stats.cash')} className="flex items-center gap-1 text-xl font-bold">
                    {t('stats.cash')}
                    <InfoPopover label={t('stats.cash')}>{t('stats.timelineHelp') + '\n\n' + t('stats.scaleHelp')}</InfoPopover>
                </h3>
                {actions}
            </div>
            <p className="my-3 text-sm text-slate-200">
                {t('stats.net')} · {monthName(selectedMonth + '-01')}{' '}
                <b className={`block text-xl sm:inline ${current && Number(net(current)) < 0 ? 'text-red-400' : 'text-primary-300'}`}>{current ? money(net(current)) : '—'}</b>
            </p>
            {!query.data ? (
                <ReportStatus error={query.isError} retry={() => void query.refetch()} />
            ) : (
                <>
                    <div ref={chartRef}>
                    <CashFlowChart
                        periods={periods}
                        currency={scope.currency}
                        selectedMonth={selectedMonth}
                        onSelect={onSelect}
                        hasOlder={query.hasPreviousPage}
                        hasNewer={query.hasNextPage}
                        loading={query.isFetching}
                        loadingEdge={query.isFetchingPreviousPage ? 'start' : query.isFetchingNextPage ? 'end' : undefined}
                        onLoadOlder={() => void loadMonth('start')}
                        onLoadNewer={() => void loadMonth('end')}
                    />
                    </div>
                    {!query.isFetching && (query.isFetchNextPageError || query.isFetchPreviousPageError) ? (
                        <div role="alert" className="flex flex-wrap items-center gap-3">
                            <span>{t('stats.monthLoadError')}</span>
                            <button className="min-h-11 font-semibold underline" onClick={() => {
                                const edge = query.isFetchPreviousPageError ? 'start' : 'end';
                                chartRef.current?.querySelector<HTMLButtonElement>(`button[data-edge="${edge}"]`)?.focus();
                                void loadMonth(edge);
                            }}>
                                {t('moneyBack.retry')}
                            </button>
                        </div>
                    ) : null}
                    <button
                        className="min-h-11 text-sm font-semibold text-emerald-200 underline"
                        onClick={() => setFiguresOpen(true)}
                    >
                        {t('stats.figures')}
                    </button>
                </>
            )}
            {figuresOpen && (
                <AverioDialog
                    open
                    animated
                    title={t('stats.figures')}
                    closeLabel={t('common.actions.close')}
                    onDismiss={() => setFiguresOpen(false)}
                >
                    <div className="overflow-auto">
                        <table className="w-full text-start text-sm">
                            <thead>
                                <tr>
                                    {['month', 'income', 'expenses', 'net'].map((k) => (
                                        <th key={k} className="p-2 text-start">
                                            {t('stats.' + k)}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {periods.map((p) => (
                                    <tr key={p.from}>
                                        {[monthName(p.from), money(p.income), money(p.expenses), money(net(p))].map(
                                            (value, i) => (
                                                <td key={i} className="p-2">
                                                    {value}
                                                </td>
                                            ),
                                        )}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </AverioDialog>
            )}
        </section>
    );
}
