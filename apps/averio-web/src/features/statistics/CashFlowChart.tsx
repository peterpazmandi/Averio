import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { parseISO } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { formatDecimalAmount, subtractDecimalAmounts } from '../../shared/money/decimalAmount';

export type CashFlowPeriod = { from: string; income: string; expenses: string };
type Props = {
    periods: CashFlowPeriod[];
    currency: string;
    selectedMonth?: string;
    onSelect?: (month: string) => void;
    hasOlder?: boolean;
    hasNewer?: boolean;
    loading?: boolean;
    loadingEdge?: 'start' | 'end';
    onLoadOlder?: () => void;
    onLoadNewer?: () => void;
};

export function CashFlowChart({
    periods,
    currency,
    selectedMonth,
    onSelect,
    hasOlder,
    hasNewer,
    loading,
    loadingEdge,
    onLoadOlder,
    onLoadNewer,
}: Props) {
    const { t, i18n } = useTranslation();
    const scrollRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<HTMLDivElement>(null);
    const rowRef = useRef<HTMLDivElement>(null);
    const tooltipRef = useRef<HTMLDivElement>(null);
    const drag = useRef<{ x: number; left: number } | null>(null);
    const suppressClick = useRef(false);
    const positioned = useRef(false);
    const edgeAfterLoad = useRef<{ edge: 'start' | 'end'; width: number; left: number; advance: boolean } | null>(null);
    const [edges, setEdges] = useState({ start: false, end: true });
    const [overflows, setOverflows] = useState(false);
    const [active, setActive] = useState<{ from: string; center: number } | null>(null);
    const [focusedMonth, setFocusedMonth] = useState(selectedMonth);
    const hovering = useRef(false);
    const tooltipId = useId();
    const patternId = useId();
    const money = (value: string) => formatDecimalAmount(value, currency, i18n.language);
    const monthName = (date: string) =>
        parseISO(date).toLocaleDateString(i18n.language, {
            month: 'short',
            year: 'numeric',
        });
    const peakAmount = periods.flatMap((p) => [p.income, p.expenses])
        .reduce((largest, value) => subtractDecimalAmounts(value, largest).startsWith('-') ? largest : value, '0');
    const peak = Number(peakAmount);
    const compactPeak = new Intl.NumberFormat(i18n.language, {
        style: 'currency',
        currency,
        notation: 'compact',
        maximumSignificantDigits: 3,
    }).format(peak);
    const height = (value: string) => (Math.max(0, Number(value)) / (peak || 1)) * 132;
    const first = periods[0]?.from;
    const last = periods.at(-1)?.from;
    const activePeriod = periods.find((p) => p.from === active?.from);
    const tabMonth = periods.some((p) => p.from.slice(0, 7) === focusedMonth)
        ? focusedMonth : (periods.find((p) => p.from.slice(0, 7) === selectedMonth) ?? periods.at(-1))?.from.slice(0, 7);

    useEffect(() => {
        if (!active) return;
        const dismiss = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setActive(null);
        };
        document.addEventListener('keydown', dismiss);
        return () => document.removeEventListener('keydown', dismiss);
    }, [active]);

    useLayoutEffect(() => {
        const chart = chartRef.current;
        const tooltip = tooltipRef.current;
        if (!active || !chart || !tooltip) return;
        const bounds = chart.getBoundingClientRect();
        const min = 12 - bounds.left;
        const max = window.innerWidth - 12 - bounds.left - tooltip.offsetWidth;
        tooltip.style.left = `${Math.max(min, Math.min(max, active.center - tooltip.offsetWidth / 2))}px`;
    }, [active, activePeriod?.income, activePeriod?.expenses, currency, i18n.language]);

    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        if (!positioned.current) el.scrollLeft = el.scrollWidth;
        else if (edgeAfterLoad.current) {
            const { edge, width, left, advance } = edgeAfterLoad.current;
            const step = advance ? el.clientWidth * 0.8 : 0;
            el.scrollLeft = edge === 'start'
                ? el.scrollWidth - width + left - step
                : left + step;
        }
        positioned.current = true;
        edgeAfterLoad.current = null;
        const update = () => {
            if (edgeAfterLoad.current && !edgeAfterLoad.current.advance) edgeAfterLoad.current.left = el.scrollLeft;
            // Compare against the full row so the controls do not create their own overflow.
            if (rowRef.current) setOverflows(el.scrollWidth > rowRef.current.clientWidth + 2);
            setEdges({
                start: el.scrollLeft <= 2,
                end: el.scrollWidth - el.clientWidth - el.scrollLeft <= 2,
            });
            setActive(null);
        };
        update();
        el.addEventListener('scroll', update, { passive: true });
        const observer = new ResizeObserver(update);
        observer.observe(el);
        if (rowRef.current) observer.observe(rowRef.current);
        return () => {
            el.removeEventListener('scroll', update);
            observer.disconnect();
        };
    }, [first, last]);

    function showTooltip(element: HTMLButtonElement, from: string) {
        const chart = chartRef.current?.getBoundingClientRect();
        if (!chart) return;
        const button = element.getBoundingClientRect();
        setActive({
            from,
            center: button.left + button.width / 2 - chart.left,
        });
    }

    function move(edge: 'start' | 'end') {
        const el = scrollRef.current;
        if (!el || loading) return;
        setActive(null);
        if (edge === 'start' ? edges.start : edges.end) {
            edgeAfterLoad.current = { edge, width: el.scrollWidth, left: el.scrollLeft, advance: true };
            (edge === 'start' ? onLoadOlder : onLoadNewer)?.();
        } else {
            el.scrollBy({
                left: (edge === 'start' ? -1 : 1) * el.clientWidth * 0.8,
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
            });
        }
    }

    return (
        <div
            ref={chartRef}
            className="relative min-w-0"
            onMouseEnter={() => { hovering.current = true; }}
            onMouseLeave={() => {
                hovering.current = false;
                if (!chartRef.current?.contains(document.activeElement)) setActive(null);
            }}
        >
            <svg aria-hidden="true" className="absolute size-0">
                <defs>
                    <pattern id={patternId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                        <path d="M0 0V6" stroke="white" strokeOpacity=".7" strokeWidth="2" />
                    </pattern>
                </defs>
            </svg>
            <div className="flex gap-3 text-xs">
                <span className="flex items-center gap-1">
                    <i className="size-2 rounded-sm bg-primary-500" />
                    {t('stats.income')}
                </span>
                <span className="flex items-center gap-1">
                    <svg aria-hidden="true" className="size-3"><rect width="12" height="12" fill="#ef4444" /><rect width="12" height="12" fill={`url(#${patternId})`} /></svg>
                    {t('stats.expenses')}
                </span>
            </div>
            <div ref={rowRef} className="flex min-w-0 items-center gap-1">
            {(overflows || hasOlder || hasNewer) && (
                <button
                    type="button"
                    data-edge="start"
                    aria-label={t('stats.loadOlder')}
                    disabled={!loading && edges.start && !hasOlder}
                    aria-disabled={loading || (edges.start && !hasOlder)}
                    onClick={() => move('start')}
                    className={`flex size-11 shrink-0 items-center justify-center rounded-full border border-slate-400/40 bg-slate-500/10 hover:bg-slate-500/20 focus-visible:outline-2 focus-visible:outline-primary-500 ${loadingEdge === 'start' ? '' : 'aria-disabled:opacity-40'}`}
                >
                    {loadingEdge === 'start' ? (
                        <span aria-hidden="true" className="size-5 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />
                    ) : (
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="m15 18-6-6 6-6" />
                        </svg>
                    )}
                </button>
            )}
            <div className="relative min-w-0 flex-1">
            <div data-testid="cash-flow-axis-maximum" className="pointer-events-none absolute start-1 top-1 whitespace-nowrap text-xs opacity-90">
                <span aria-hidden="true">≈{compactPeak}</span>
                <span className="sr-only">{t('stats.scale', { amount: money(peakAmount) })}</span>
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute start-0 top-9 h-[132px] border-s border-slate-400/40" />
            <div
                ref={scrollRef}
                role="region"
                aria-label={t('stats.timeline')}
                tabIndex={0}
                className="min-w-0 cursor-grab overflow-x-auto overscroll-x-contain rounded-lg border-b border-slate-400 pt-5 pb-2 select-none [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-primary-500 active:cursor-grabbing [&::-webkit-scrollbar]:hidden"
                onPointerDown={(event) => {
                    suppressClick.current = false;
                    if (edgeAfterLoad.current) {
                        edgeAfterLoad.current.advance = false;
                        edgeAfterLoad.current.left = event.currentTarget.scrollLeft;
                    }
                    if (event.pointerType === 'mouse' && event.button === 0)
                        drag.current = {
                            x: event.clientX,
                            left: event.currentTarget.scrollLeft,
                        };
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
                    if (edgeAfterLoad.current) {
                        edgeAfterLoad.current.advance = false;
                        edgeAfterLoad.current.left = el.scrollLeft;
                    }
                    event.preventDefault();
                }}
            >
                <div className="flex w-max min-w-full justify-evenly gap-2">
                    {periods.map((p) => {
                        const profit = subtractDecimalAmounts(p.income, p.expenses);
                        return (
                            <button
                                key={p.from}
                                type="button"
                                tabIndex={p.from.slice(0, 7) === tabMonth ? 0 : -1}
                                data-month={p.from.slice(0, 7)}
                                aria-pressed={onSelect ? p.from.slice(0, 7) === selectedMonth : undefined}
                                aria-describedby={active?.from === p.from ? tooltipId : undefined}
                                aria-label={`${monthName(p.from)}, ${t('stats.income')} ${money(p.income)}, ${t('stats.expenses')} ${money(p.expenses)}, ${t('stats.net')} ${money(profit)}`}
                                className="w-20 shrink-0 rounded-lg px-2 py-2 text-center hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500 aria-pressed:bg-slate-500/20"
                                onMouseEnter={(event) => showTooltip(event.currentTarget, p.from)}
                                onFocus={(event) => {
                                    setFocusedMonth(p.from.slice(0, 7));
                                    showTooltip(event.currentTarget, p.from);
                                }}
                                onBlur={() => { if (!hovering.current) setActive(null); }}
                                onKeyDown={(event) => {
                                    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                                    const buttons = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button[data-month]') ?? []);
                                    const index = buttons.indexOf(event.currentTarget);
                                    const next = buttons[index + (event.key === 'ArrowLeft' ? -1 : 1)];
                                    if (next) {
                                        next.focus();
                                        next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                                    }
                                    event.preventDefault();
                                }}
                                onClick={(event) => {
                                    showTooltip(event.currentTarget, p.from);
                                    onSelect?.(p.from.slice(0, 7));
                                }}
                            >
                                <svg viewBox="0 0 64 144" className="h-36 w-full" aria-hidden="true">
                                    <rect
                                        x="8"
                                        y={140 - height(p.income)}
                                        width="20"
                                        height={height(p.income)}
                                        rx="4"
                                        className="fill-primary-500"
                                    />
                                    <rect
                                        x="36"
                                        y={140 - height(p.expenses)}
                                        width="20"
                                        height={height(p.expenses)}
                                        rx="4"
                                        className="fill-red-500"
                                    />
                                    <rect x="36" y={140 - height(p.expenses)} width="20" height={height(p.expenses)} rx="4" fill={`url(#${patternId})`} />
                                    <path d="M4 140H60" stroke="#94a3b8" strokeOpacity="0.4" />
                                </svg>
                                <span className="mt-2 block text-xs font-semibold">{monthName(p.from)}</span>
                            </button>
                        );
                    })}
                </div>
            </div>
            </div>
            {(overflows || hasOlder || hasNewer) && (
                <button
                    type="button"
                    data-edge="end"
                    aria-label={t('stats.loadNewer')}
                    disabled={!loading && edges.end && !hasNewer}
                    aria-disabled={loading || (edges.end && !hasNewer)}
                    onClick={() => move('end')}
                    className={`flex size-11 shrink-0 items-center justify-center rounded-full border border-slate-400/40 bg-slate-500/10 hover:bg-slate-500/20 focus-visible:outline-2 focus-visible:outline-primary-500 ${loadingEdge === 'end' ? '' : 'aria-disabled:opacity-40'}`}
                >
                    {loadingEdge === 'end' ? (
                        <span aria-hidden="true" className="size-5 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />
                    ) : (
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="m9 18 6-6-6-6" />
                        </svg>
                    )}
                </button>
            )}
            </div>
            <span className="sr-only" role="status">
                {loadingEdge === 'start' ? t('stats.loadingOlder') : loadingEdge === 'end' ? t('stats.loadingNewer') : ''}
            </span>
            {active && activePeriod && (
                <div
                    ref={tooltipRef}
                    id={tooltipId}
                    role="tooltip"
                    className="absolute bottom-full z-10 w-max min-w-[190px] max-w-[calc(100vw-24px)] overflow-x-auto rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-900 shadow-lg dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                >
                    <strong>{monthName(activePeriod.from)}</strong>
                    <div className="mt-1 flex w-max min-w-full justify-between gap-3">
                        <span className="whitespace-nowrap">{t('stats.income')}</span>
                        <b className="whitespace-nowrap text-primary-700 dark:text-primary-300">{money(activePeriod.income)}</b>
                    </div>
                    <div className="flex w-max min-w-full justify-between gap-3">
                        <span className="whitespace-nowrap">{t('stats.expenses')}</span>
                        <b className="whitespace-nowrap text-red-600 dark:text-red-400">{money(activePeriod.expenses)}</b>
                    </div>
                    <div className="flex w-max min-w-full justify-between gap-3">
                        <span className="whitespace-nowrap">{t('stats.net')}</span>
                        <b
                            className={
                                Number(subtractDecimalAmounts(activePeriod.income, activePeriod.expenses)) < 0
                                    ? 'whitespace-nowrap text-red-600 dark:text-red-400'
                                    : 'whitespace-nowrap text-primary-700 dark:text-primary-300'
                            }
                        >
                            {money(subtractDecimalAmounts(activePeriod.income, activePeriod.expenses))}
                        </b>
                    </div>
                </div>
            )}
        </div>
    );
}
