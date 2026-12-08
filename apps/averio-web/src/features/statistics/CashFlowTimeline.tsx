import { useLayoutEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { addMonths, format, parseISO } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioDialog } from '../../shared/components/ui/AverioDialog';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { formatDecimalAmount } from '../../shared/money/decimalAmount';
import type { StatisticsTotals } from '../../shared/api/generated';
import { reports, type ReportScope } from './reportQueries';
import { net, reportEnd } from './reportMath';
import { ReportStatus } from './ReportParts';

type Props = {
    scope: ReportScope;
    anchorMonth: string;
    selectedMonth: string;
    today: string;
    enabled: boolean;
    current?: StatisticsTotals;
    onSelect: (month: string) => void;
};
const adjacentMonth = (date: string, offset: number) => format(addMonths(parseISO(date), offset), 'yyyy-MM');

export function CashFlowTimeline({ scope, anchorMonth, selectedMonth, today, enabled, current, onSelect }: Props) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const [figuresOpen, setFiguresOpen] = useState(false);
    const scrollRef = useRef<HTMLDivElement>(null);
    const drag = useRef<{ x: number; left: number } | null>(null);
    const suppressClick = useRef(false);
    const scrollToEdge = useRef<'start' | 'end' | null>(null);
    const positioned = useRef(false);
    const [edges, setEdges] = useState({ start: false, end: true });
    const query = useInfiniteQuery({
        queryKey: reports.timelineKey(scope, anchorMonth, today),
        initialPageParam: anchorMonth,
        enabled,
        queryFn: async ({ pageParam }) => {
            // Reuse the overview request/cache, including its scope and privacy rules.
            const overview = await cache.fetchQuery(reports.overview(scope, reportEnd(pageParam, today)));
            return pageParam === anchorMonth ? overview.trend : [overview.current];
        },
        getPreviousPageParam: (first) => (first[0].from > '0002-01-01' ? adjacentMonth(first[0].from, -1) : undefined),
        getNextPageParam: (last) =>
            last.at(-1)!.from.slice(0, 7) < today.slice(0, 7) ? adjacentMonth(last.at(-1)!.from, 1) : undefined,
    });
    const periods = query.data?.pages.flat() ?? [];
    const first = periods[0]?.from;
    const last = periods.at(-1)?.from;
    const money = (value: string) => formatDecimalAmount(value, scope.currency, i18n.language);
    const monthName = (date: string) =>
        parseISO(date).toLocaleDateString(i18n.language, { month: 'short', year: 'numeric' });
    const peak = Math.max(1, ...periods.flatMap((p) => [Number(p.income), Number(p.expenses)]));
    const height = (value: string) => (Math.max(0, Number(value)) / peak) * 132;

    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        if (!positioned.current || scrollToEdge.current === 'end') el.scrollLeft = el.scrollWidth;
        if (scrollToEdge.current === 'start') el.scrollLeft = 0;
        if (scrollToEdge.current) {
            const buttons = el.querySelectorAll<HTMLButtonElement>('[data-month]');
            const button = scrollToEdge.current === 'start' ? buttons[0] : buttons[buttons.length - 1];
            button?.focus({ preventScroll: true });
        }
        positioned.current = true;
        scrollToEdge.current = null;
        const update = () =>
            setEdges({ start: el.scrollLeft <= 2, end: el.scrollWidth - el.clientWidth - el.scrollLeft <= 2 });
        update();
        el.addEventListener('scroll', update, { passive: true });
        const observer = new ResizeObserver(update);
        observer.observe(el);
        return () => {
            el.removeEventListener('scroll', update);
            observer.disconnect();
        };
    }, [first, last]);

    async function loadMonth(edge: 'start' | 'end') {
        scrollToEdge.current = edge;
        const result = await (edge === 'start' ? query.fetchPreviousPage() : query.fetchNextPage());
        if (result.isError) scrollToEdge.current = null;
    }

    return (
        <section className="min-w-0 rounded-[17px] border-l-[3px] border-primary-500 bg-[#132b35] p-4 text-white sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 aria-label={t('stats.cash')} className="flex items-center gap-1 text-xl font-bold">
                    {t('stats.cash')}
                    <InfoPopover label={t('stats.cash')}>{t('stats.timelineHelp')}</InfoPopover>
                </h3>
                <div className="flex gap-3 text-xs">
                    <span className="flex items-center gap-1">
                        <i className="size-2 rounded-sm bg-[#53ddb1]" />
                        {t('stats.income')}
                    </span>
                    <span className="flex items-center gap-1">
                        <i className="size-2 rounded-sm bg-[#a9a0e3]" />
                        {t('stats.expenses')}
                    </span>
                </div>
            </div>
            <p className="my-3 text-sm text-slate-200">
                {t('stats.net')} · {monthName(selectedMonth + '-01')}{' '}
                <b className="block text-xl text-white sm:inline">{current ? money(net(current)) : '—'}</b>
            </p>
            {!query.data ? (
                <ReportStatus error={query.isError} retry={() => void query.refetch()} />
            ) : (
                <>
                    <div
                        ref={scrollRef}
                        role="region"
                        aria-label={t('stats.timeline')}
                        tabIndex={0}
                        className="cursor-grab overflow-x-auto overscroll-x-contain rounded-lg border-b border-slate-500 pb-2 select-none focus-visible:outline-2 focus-visible:outline-emerald-300 active:cursor-grabbing"
                        onPointerDown={(event) => {
                            suppressClick.current = false;
                            if (event.pointerType !== 'mouse' || event.button !== 0) return;
                            drag.current = { x: event.clientX, left: event.currentTarget.scrollLeft };
                        }}
                        onPointerMove={(event) => {
                            if (!drag.current) return;
                            const distance = event.clientX - drag.current.x;
                            if (!suppressClick.current && Math.abs(distance) < 6) return;
                            suppressClick.current = true;
                            event.currentTarget.setPointerCapture(event.pointerId);
                            event.preventDefault();
                            event.currentTarget.scrollLeft = drag.current.left - distance;
                        }}
                        onPointerUp={(event) => {
                            drag.current = null;
                            if (event.currentTarget.hasPointerCapture(event.pointerId))
                                event.currentTarget.releasePointerCapture(event.pointerId);
                        }}
                        onPointerLeave={(event) => {
                            if (!event.currentTarget.hasPointerCapture(event.pointerId)) drag.current = null;
                        }}
                        onPointerCancel={() => {
                            drag.current = null;
                        }}
                        onLostPointerCapture={() => {
                            drag.current = null;
                        }}
                        onClickCapture={(event) => {
                            if (suppressClick.current) {
                                event.preventDefault();
                                event.stopPropagation();
                                suppressClick.current = false;
                            }
                        }}
                        onKeyDown={(event) => {
                            if (event.target !== event.currentTarget) return;
                            const el = event.currentTarget;
                            if (event.key === 'ArrowLeft') el.scrollLeft -= 92;
                            else if (event.key === 'ArrowRight') el.scrollLeft += 92;
                            else if (event.key === 'Home') el.scrollLeft = 0;
                            else if (event.key === 'End') el.scrollLeft = el.scrollWidth;
                            else return;
                            event.preventDefault();
                        }}
                    >
                        <div className="flex w-max min-w-full gap-2">
                            {periods.map((p) => (
                                <button
                                    key={p.from}
                                    type="button"
                                    data-month={p.from.slice(0, 7)}
                                    aria-pressed={p.from.slice(0, 7) === selectedMonth}
                                    aria-label={
                                        monthName(p.from) +
                                        ', ' +
                                        t('stats.income') +
                                        ' ' +
                                        money(p.income) +
                                        ', ' +
                                        t('stats.expenses') +
                                        ' ' +
                                        money(p.expenses)
                                    }
                                    className="w-20 shrink-0 rounded-lg px-2 py-2 text-center hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-300 aria-pressed:bg-white/15"
                                    onClick={() => onSelect(p.from.slice(0, 7))}
                                >
                                    <svg viewBox="0 0 64 144" className="h-36 w-full" aria-hidden="true">
                                        <rect
                                            x="8"
                                            y={140 - height(p.income)}
                                            width="20"
                                            height={height(p.income)}
                                            rx="4"
                                            fill="#53ddb1"
                                        />
                                        <rect
                                            x="36"
                                            y={140 - height(p.expenses)}
                                            width="20"
                                            height={height(p.expenses)}
                                            rx="4"
                                            fill="#a9a0e3"
                                        />
                                        <path d="M4 140H60" stroke="#94a3b8" strokeOpacity="0.4" />
                                    </svg>
                                    <span className="mt-2 block text-xs font-semibold">{monthName(p.from)}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="mt-2 flex min-h-11 items-center justify-between gap-2">
                        <div>
                            {edges.start && query.hasPreviousPage && (
                                <AverioButton disabled={query.isFetching} onClick={() => void loadMonth('start')}>
                                    <span aria-hidden="true">←</span>
                                    {t('stats.loadOlder')}
                                </AverioButton>
                            )}
                        </div>
                        <div>
                            {edges.end && query.hasNextPage && (
                                <AverioButton disabled={query.isFetching} onClick={() => void loadMonth('end')}>
                                    {t('stats.loadNewer')}
                                    <span aria-hidden="true">→</span>
                                </AverioButton>
                            )}
                        </div>
                    </div>
                    {query.isFetchNextPageError || query.isFetchPreviousPageError ? (
                        <p role="alert">{t('stats.monthLoadError')}</p>
                    ) : null}
                    {query.isFetchingNextPage || query.isFetchingPreviousPage ? (
                        <p role="status">{t('common.status.loading')}</p>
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
