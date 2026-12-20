import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { parseISO } from 'date-fns';
import { AverioCard } from '../../../shared/components/ui/AverioCard';
import { AverioButton } from '../../../shared/components/ui/AverioButton';
import { AverioDialog } from '../../../shared/components/ui/AverioDialog';
import { AverioField, AverioInput, AverioSelect } from '../../../shared/components/ui/AverioFormControls';
import { InfoPopover } from '../../../shared/components/ui/InfoPopover';
import { ConceptIcon, type ConceptIconName } from '../../../shared/components/concept/ConceptIcon';
import { formatDecimalAmount, subtractDecimalAmounts, sumDecimalAmounts } from '../../../shared/money/decimalAmount';
import { householdQueries } from '../../household/householdQueries';
import { getCategoryDisplayName } from '../categoryLocalization';
import { reports } from '../../statistics/reportQueries';
import { changes, reportEnd, savingsRate } from '../../statistics/reportMath';
import { CategoryEntries, ReportHeading, ReportStatus } from '../../statistics/ReportParts';
import { CashFlowTimeline } from '../../statistics/CashFlowTimeline';
import { PremiumReports, type PremiumTool } from '../../statistics/PremiumReports';
import { useTransactionToday } from '../useTransactionToday';
import type { StatisticsCategory, StatisticsTotals } from '../../../shared/api/generated';

export type StatisticsFilters = { month?: string; reportCurrency?: string; personal?: boolean };
type Props = {
    userId: string;
    householdId: string;
    filters: StatisticsFilters;
    onFilter: (filters: StatisticsFilters) => void;
};
type Panel = PremiumTool | 'upgrade' | { category: StatisticsCategory; periods: { from: string; to: string }[] };

function PremiumAction({ tool, onClick }: { tool: PremiumTool; onClick: () => void }) {
    const { t } = useTranslation();
    return (
        <AverioButton aria-description={t('stats.premiumFeature')} onClick={onClick}>
            {t('stats.' + tool)}
            <span className="text-amber-600 dark:text-amber-300"><ConceptIcon name="crown" /></span>
        </AverioButton>
    );
}

function MetricTrend({ values, months, label }: { values: (number | null)[]; months: string[]; label: string }) {
    const { t, i18n } = useTranslation();
    const monthName = (value: string) =>
        parseISO(value).toLocaleDateString(i18n.language, { month: 'short', year: 'numeric' });
    const points = values.filter((value): value is number => value !== null);
    if (!points.length) return <p className="mt-3 text-xs text-slate-500">{t('stats.noTrend')}</p>;
    const min = Math.min(...points),
        max = Math.max(...points);
    const line = values
        .map((v, i) =>
            v === null
                ? ''
                : (i === 0 || values[i - 1] === null ? 'M' : 'L') +
                  (4 + (i * 272) / Math.max(1, values.length - 1)) +
                  ' ' +
                  (max === min ? 30 : 54 - ((v - min) / (max - min)) * 48),
        )
        .join(' ');
    return (
        <figure className="mt-3 w-full">
            <svg
                className="h-16 w-full text-primary-600 dark:text-primary-300"
                viewBox="0 0 280 60"
                preserveAspectRatio="none"
                role="img"
                aria-label={t('stats.trendLabel', {
                    metric: label,
                    from: monthName(months[0]),
                    to: monthName(months.at(-1)!),
                })}
            >
                <path d="M4 55H276" stroke="currentColor" strokeOpacity="0.15" />
                <path
                    d={line}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                />
            </svg>
            <figcaption className="mt-1 flex justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                <span>{monthName(months[0])}</span>
                <span>{monthName(months.at(-1)!)}</span>
            </figcaption>
        </figure>
    );
}

function CategoryList({ categories, total, money, name, rate, onSelect }: {
    categories: StatisticsCategory[];
    total: string;
    money: (value: string) => string;
    name: (category: StatisticsCategory) => string;
    rate: (value: number | null) => string;
    onSelect: (category: StatisticsCategory) => void;
}) {
    const { t } = useTranslation();
    const [visible, setVisible] = useState(10);
    const listRef = useRef<HTMLDivElement>(null);
    const focusIndex = useRef<number | null>(null);
    const listId = useId();
    const sorted = [...categories].sort((a, b) => Number(b.amount) - Number(a.amount));
    const shown = Math.min(visible, sorted.length);
    useLayoutEffect(() => {
        if (focusIndex.current === null) return;
        listRef.current?.querySelectorAll<HTMLButtonElement>('[data-category-entry]')[focusIndex.current]?.focus();
        focusIndex.current = null;
    }, [visible]);

    return (
        <>
            <div id={listId} ref={listRef} className="grid grid-cols-[minmax(0,1fr)_max-content]">
                {sorted.slice(0, visible).map((c) => (
                    <button
                        data-category-entry
                        className="col-span-2 grid min-h-12 grid-cols-subgrid items-center gap-3 border-b border-slate-200 py-2 text-start dark:border-slate-700"
                        key={c.id ?? 'boundary'}
                        onClick={() => onSelect(c)}
                    >
                        <span className="min-w-0">
                            <span className="block break-words">{name(c)}</span>
                            <svg
                                className="mt-1 h-2 w-full max-w-24 text-emerald-500"
                                viewBox="0 0 100 8"
                                aria-hidden="true"
                            >
                                <rect width="100" height="8" rx="4" fill="currentColor" opacity=".14" />
                                <rect
                                    width={Math.min(100, (100 * Number(c.amount)) / Number(total))}
                                    height="8"
                                    rx="4"
                                    fill="currentColor"
                                />
                            </svg>
                        </span>
                        <span className="min-w-0 text-end tabular-nums">
                            <b className="block overflow-x-auto whitespace-nowrap">{money(c.amount)}</b>
                            <small className="block text-slate-600 dark:text-slate-300">
                                {rate(Number(total) === 0 ? null : (Number(c.amount) / Number(total)) * 100)}
                            </small>
                        </span>
                    </button>
                ))}
            </div>
            <span className="sr-only" role="status">{t('stats.categoriesShown', { shown, total: sorted.length })}</span>
            {shown < sorted.length && (
                <div className="mt-3 flex justify-center">
                    <AverioButton aria-controls={listId} onClick={() => {
                        if (visible + 10 >= sorted.length) focusIndex.current = visible;
                        setVisible((count) => count + 10);
                    }}>
                        {t('stats.loadMoreCategories')}
                        <ConceptIcon name="chevronDown" />
                    </AverioButton>
                </div>
            )}
        </>
    );
}

export function StatisticsPage({ userId, householdId, filters, onFilter }: Props) {
    const { t, i18n } = useTranslation();
    const [panel, setPanel] = useState<Panel | null>(null);
    const today = useTransactionToday().toISOString().slice(0, 10);
    const month = filters.month ?? today.slice(0, 7);
    const [timelineAnchor, setTimelineAnchor] = useState(month);
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [categoryPeriod, setCategoryPeriod] = useState<'month' | 'year'>('month');
    const personal = filters.personal ?? false;
    const household = useQuery(householdQueries.detail(userId, householdId));
    const currency = filters.reportCurrency ?? household.data?.preferredCurrency ?? 'EUR';
    const scope = { userId, householdId, currency, personal };
    const to = reportEnd(month, today);
    const query = useQuery({
        ...reports.overview(scope, to),
        enabled: Boolean(filters.reportCurrency) || !household.isPending,
    });
    const data = query.data;
    const money = (s: string) => formatDecimalAmount(s, currency, i18n.language);
    const date = (s: string, opts: Intl.DateTimeFormatOptions) => parseISO(s).toLocaleDateString(i18n.language, opts);
    const range = (p: StatisticsTotals) =>
        date(p.from, { day: 'numeric', month: 'short' }) +
        ' – ' +
        date(p.to, { day: 'numeric', month: 'short', year: 'numeric' });
    const name = (c: StatisticsCategory) => (c.id ? getCategoryDisplayName(c, t) : t('stats.boundary'));
    const changeFilters = (next: StatisticsFilters) => {
        setPanel(null);
        onFilter({ ...filters, ...next });
    };
    const signed = (s: string) => (Number(s) > 0 ? '+' : '') + money(s);
    const drivers = data ? changes(data.current.categories, data.previous.categories) : [];
    const panelTitle = typeof panel === 'object' && panel ? name(panel.category) : panel ? t('stats.' + panel) : '';
    const metrics: { label: string; icon: ConceptIconName; value: string; delta: string }[] = [];
    const rate = (v: number | null) =>
        v == null
            ? '—'
            : new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 }).format(v / 100);
    if (data) {
        const { current, previous } = data;
        const now = savingsRate(current),
            prior = savingsRate(previous);
        metrics.push(
            {
                label: 'income',
                icon: 'accounts',
                value: money(current.income),
                delta: signed(subtractDecimalAmounts(current.income, previous.income)),
            },
            {
                label: 'expenses',
                icon: 'receipt',
                value: money(current.expenses),
                delta: signed(subtractDecimalAmounts(current.expenses, previous.expenses)),
            },
            {
                label: 'rate',
                icon: 'statistics',
                value: rate(now),
                delta:
                    now == null || prior == null
                        ? '—'
                        : t('stats.points', {
                              value: new Intl.NumberFormat(i18n.language, {
                                  maximumFractionDigits: 1,
                                  signDisplay: 'exceptZero',
                              }).format(now - prior),
                          }),
            },
        );
    }
    const openTool = (tool: PremiumTool) => setPanel(data?.premium ? tool : 'upgrade');
    const section = 'grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]';
    const yearPeriods = data?.trend.filter((p) => p.from.slice(0, 4) === month.slice(0, 4)) ?? [];
    const yearCategories = new Map<string | null, StatisticsCategory>();
    for (const period of yearPeriods) {
        for (const category of period.categories) {
            const existing = yearCategories.get(category.id);
            yearCategories.set(category.id, {
                ...category,
                amount: sumDecimalAmounts([existing?.amount ?? '0', category.amount]),
            });
        }
    }
    const categories = categoryPeriod === 'year' ? [...yearCategories.values()] : data?.current.categories ?? [];
    const categoryTotal = categoryPeriod === 'year'
        ? sumDecimalAmounts(yearPeriods.map((p) => p.expenses))
        : data?.current.expenses ?? '0';
    const categoryRange = { from: categoryPeriod === 'year' ? month.slice(0, 4) + '-01-01' : data?.current.from ?? '', to };
    const annualIncome = sumDecimalAmounts(data?.trend.map((p) => p.income) ?? []);
    const annualExpenses = sumDecimalAmounts(data?.trend.map((p) => p.expenses) ?? []);
    return (
        <section className="grid min-w-0 gap-5">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0 flex-1">
                    <h2
                        id="statistics-title"
                        aria-label={t('transactionManagement.statistics')}
                        className="flex items-center gap-1 text-xl font-bold tracking-tight sm:text-3xl"
                    >
                        {t('transactionManagement.statistics')}
                        <InfoPopover label={t('transactionManagement.statistics')}>{t('stats.scopeHelp')}</InfoPopover>
                    </h2>
                    {data && (
                        <p className="text-sm text-slate-600 dark:text-slate-300">
                            {range(data.current)} · {t('stats.vs')} {range(data.previous)}
                        </p>
                    )}
                </div>
                {data && (
                    <div className="flex flex-wrap gap-2">
                        <PremiumAction tool="compare" onClick={() => openTool('compare')} />
                        <PremiumAction tool="export" onClick={() => openTool('export')} />
                    </div>
                )}
                <AverioButton
                    size="icon"
                    className="sm:hidden"
                    aria-label={t('transactionManagement.filters')}
                    aria-expanded={filtersOpen}
                    aria-controls="statistics-filters"
                    onClick={() => setFiltersOpen(!filtersOpen)}
                >
                    <ConceptIcon name="filters" />
                </AverioButton>
                <div
                    id="statistics-filters"
                    className={
                        'grid w-full transition-[grid-template-rows,opacity,visibility,margin] duration-300 ease-out motion-reduce:transition-none sm:mt-0 sm:w-auto sm:grid-rows-[1fr] sm:visible sm:opacity-100 print:hidden ' +
                        (filtersOpen
                            ? 'mt-0 grid-rows-[1fr] visible opacity-100'
                            : '-mt-4 grid-rows-[0fr] invisible opacity-0')
                    }
                >
                    <div className="min-h-0 overflow-hidden">
                        <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:flex sm:flex-wrap sm:gap-2 sm:border-0 sm:bg-transparent sm:p-0 dark:border-slate-700 dark:bg-[#0D1726] sm:dark:bg-transparent">
                            <AverioField>
                                {t('stats.month')}
                                <AverioInput
                                    type="month"
                                    min="0002-01"
                                    max={today.slice(0, 7)}
                                    value={month}
                                    onChange={(e) => {
                                        if (
                                            /^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value) &&
                                            e.target.value >= '0002-01' &&
                                            e.target.value <= today.slice(0, 7)
                                        ) {
                                            setTimelineAnchor(e.target.value);
                                            changeFilters({ month: e.target.value });
                                        }
                                    }}
                                />
                            </AverioField>
                            <AverioField>
                                {t('stats.scope')}
                                <AverioSelect
                                    value={personal ? 'me' : 'hh'}
                                    onChange={(e) => changeFilters({ personal: e.target.value === 'me' })}
                                >
                                    <option value="hh">{t('stats.household')}</option>
                                    <option value="me">{t('stats.mine')}</option>
                                </AverioSelect>
                            </AverioField>
                            <AverioField>
                                {t('categorySpending.currency')}
                                <AverioSelect
                                    value={currency}
                                    onChange={(e) => changeFilters({ reportCurrency: e.target.value })}
                                >
                                    {['EUR', 'HUF', 'USD'].map((c) => (
                                        <option key={c}>{c}</option>
                                    ))}
                                </AverioSelect>
                            </AverioField>
                        </div>
                    </div>
                </div>
            </header>
            <div className="flex flex-wrap gap-2 sm:hidden" aria-label={t('transactionManagement.filterSummary')}>
                {[
                    date(month + '-01', { month: 'short', year: 'numeric' }),
                    t(personal ? 'stats.mine' : 'stats.household'),
                    currency,
                ].map((value) => (
                    <span
                        key={value}
                        className="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                    >
                        {value}
                    </span>
                ))}
            </div>
            {query.isError ? (
                <ReportStatus error retry={() => void query.refetch()} />
            ) : !data ? (
                <div role="status" className="grid min-w-0 grid-cols-2 gap-3 xl:grid-cols-4">
                    <span className="sr-only">{t('common.status.loading')}</span>
                    {['income', 'expenses', 'rate', 'goals'].map((metric) => (
                        <AverioCard key={metric} className="min-h-[221px] motion-safe:animate-pulse">
                            <div className="h-4 w-20 rounded bg-slate-200 dark:bg-slate-700" />
                            <div className="mt-3 h-6 w-24 rounded bg-slate-200 dark:bg-slate-700" />
                            <div className="mt-8 h-16 rounded bg-slate-100 dark:bg-slate-800" />
                        </AverioCard>
                    ))}
                </div>
            ) : (
                <>
                    <div className="grid min-w-0 grid-cols-2 gap-3 xl:grid-cols-4">
                        {metrics.map((m) => (
                            <AverioCard key={m.label}>
                                <div className="flex items-center gap-2 text-sm font-semibold">
                                    <span className="text-primary-600 dark:text-primary-300">
                                        <ConceptIcon name={m.icon} />
                                    </span>
                                    {t('stats.' + m.label)}
                                </div>
                                <strong className="mt-2 block break-words text-xl tracking-tight tabular-nums sm:text-2xl">
                                    {m.value}
                                </strong>
                                <div>
                                    <span className="text-xs text-slate-600 dark:text-slate-300">
                                        {m.delta} · {date(data.previous.from, { month: 'short' })}
                                    </span>
                                    <MetricTrend
                                        label={t('stats.' + m.label)}
                                        months={data.trend.slice(-6).map((p) => p.from)}
                                        values={data.trend
                                            .slice(-6)
                                            .map((p) =>
                                                m.label === 'rate'
                                                    ? savingsRate(p)
                                                    : Number(
                                                          m.label === 'income'
                                                                ? p.income
                                                                : p.expenses,
                                                      ),
                                            )}
                                    />
                                </div>
                            </AverioCard>
                        ))}
                        <AverioCard>
                            <div className="flex items-center gap-2 text-sm font-semibold">
                                <span className="text-primary-600 dark:text-primary-300"><ConceptIcon name="goals" /></span>
                                {t('stats.goals')}
                            </div>
                            <Link to="/app/goals" className="mt-3 inline-block font-semibold text-primary-700 underline dark:text-primary-300">{t('goals.title')}</Link>
                        </AverioCard>
                    </div>
                </>
            )}
            <div className={section}>
                <CashFlowTimeline
                    key={currency + ':' + personal + ':' + timelineAnchor}
                    scope={scope}
                    anchorMonth={timelineAnchor}
                    selectedMonth={month}
                    today={today}
                    enabled={Boolean(filters.reportCurrency) || !household.isPending}
                    current={data?.current}
                    actions={data && <PremiumAction tool="forecast" onClick={() => openTool('forecast')} />}
                    onSelect={(next) => changeFilters({ month: next })}
                    onAnchorChange={setTimelineAnchor}
                />
                {data && (
                    <AverioCard>
                        <ReportHeading title={t('stats.drivers')} help={t('stats.changeHelp')} />
                        {drivers.length === 0 && <p>{t('stats.stable')}</p>}
                        {drivers.slice(0, 3).map(({ category, delta }) => (
                            <button
                                key={category.id ?? 'boundary'}
                                onClick={() => setPanel({ category, periods: [data.current, data.previous] })}
                                className="flex min-h-11 w-full items-center justify-between gap-3 border-b border-slate-200 text-start dark:border-slate-700"
                            >
                                <span>{name(category)}</span>
                                <b>{signed(delta)}</b>
                            </button>
                        ))}
                        <div className="mt-3"><PremiumAction tool="review" onClick={() => openTool('review')} /></div>
                    </AverioCard>
                )}
            </div>
            {data && (
                <>
                    <div className={section}>
                        <AverioCard>
                            <ReportHeading title={t('stats.categories')} help={t('stats.grossHelp')} />
                            <AverioField className="mt-3">
                                {t('stats.categoryPeriod')}
                                <AverioSelect value={categoryPeriod} onChange={(event) => setCategoryPeriod(event.target.value === 'year' ? 'year' : 'month')}>
                                    <option value="month">{t('stats.selectedMonth')}</option>
                                    <option value="year">{t('stats.yearToDate')}</option>
                                </AverioSelect>
                            </AverioField>
                            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{categoryRange.from} – {categoryRange.to} · {currency}</p>
                            {categories.length === 0 && (
                                <div className="grid justify-items-center gap-3 py-5">
                                    <ConceptIcon name="statistics" />
                                    <p>{t('stats.empty')}</p>
                                    <Link
                                        className="font-semibold underline"
                                        to="/app/transactions"
                                        search={{ create: true, createKind: 'Expense' }}
                                    >
                                        {t('categorySpending.add')}
                                    </Link>
                                </div>
                            )}
                            <CategoryList
                                key={`${to}:${currency}:${personal}:${categoryPeriod}`}
                                categories={categories}
                                total={categoryTotal}
                                money={money}
                                name={name}
                                rate={rate}
                                onSelect={(category) => setPanel({ category, periods: [categoryRange] })}
                            />
                        </AverioCard>
                        <AverioCard>
                            <div>
                                <ReportHeading title={t('stats.moneyBack')} help={t('stats.recoveryHelp')} />
                                <dl className="grid grid-cols-2 gap-2">
                                    {[
                                        [t('stats.received'), data.received],
                                        [t('stats.outstanding'), data.outstanding],
                                    ].map(([label, v]) => (
                                        <div key={label}>
                                            <dt>{label}</dt>
                                            <dd className="font-bold">{money(v)}</dd>
                                        </div>
                                    ))}
                                </dl>
                                <Link
                                    to="/app/money-back"
                                    className="mt-2 inline-flex min-h-11 items-center font-semibold text-primary-700 underline dark:text-primary-300"
                                >
                                    {t('moneyBack.title')}
                                </Link>
                                <div className="mt-2"><PremiumAction tool="trueCost" onClick={() => openTool('trueCost')} /></div>
                            </div>
                            <AverioCard>
                                <ReportHeading title={t('stats.twelveMonths')} help={t('stats.twelveMonthsHelp')} />
                                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                                    {data.trend[0].from} – {data.current.to} · {currency}
                                </p>
                                <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                                    {([
                                        ['income', annualIncome],
                                        ['expenses', annualExpenses],
                                        ['net', subtractDecimalAmounts(annualIncome, annualExpenses)],
                                    ] as const).map(([key, value]) => (
                                        <div key={key}><dt>{t('stats.' + key)}</dt><dd className="font-bold tabular-nums">{money(value)}</dd></div>
                                    ))}
                                </dl>
                            </AverioCard>
                        </AverioCard>
                    </div>
                    {data.wallet && (
                        <AverioCard>
                            <ReportHeading title={t('stats.wallet')} />
                            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                {(['opening', 'granted', 'used', 'closing'] as const).map((k) => (
                                    <div key={k}>
                                        <dt>{t('stats.' + k)}</dt>
                                        <dd className="font-bold">{money(data.wallet![k])}</dd>
                                    </div>
                                ))}
                            </dl>
                        </AverioCard>
                    )}
                    {panel !== null && (
                        <AverioDialog
                            open
                            animated
                            title={panelTitle}
                            closeLabel={t('common.actions.close')}
                            onDismiss={() => setPanel(null)}
                            wide={typeof panel === 'string' && panel !== 'upgrade'}
                            className={typeof panel === 'string' && panel !== 'upgrade' ? 'max-[600px]:h-dvh max-[600px]:rounded-none' : ''}
                        >
                            {typeof panel === 'object' ? (
                                panel.category.id ? (
                                    <div className="grid gap-5">
                                        {panel.periods.map((period, index) => (
                                            <section key={period.from}>
                                                {panel.periods.length > 1 && <h3 className="font-semibold">{index === 0 ? t('stats.currentPeriod') : t('stats.comparisonPeriod')}</h3>}
                                                <CategoryEntries scope={scope} id={panel.category.id!} from={period.from} to={period.to} />
                                            </section>
                                        ))}
                                    </div>
                                ) : (
                                    <p>{t('stats.boundaryHelp')}</p>
                                )
                            ) : panel === 'upgrade' ? (
                                <div className="space-y-4"><p>{t('stats.premiumHelp')}</p><Link to="/app/premium" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 font-semibold text-white focus-visible:outline-2"><ConceptIcon name="crown" />{t('billing.title')}</Link></div>
                            ) : (
                                <div className="grid gap-5">
                                    <div className="flex flex-wrap gap-2 text-xs font-semibold" aria-label={t('stats.reportContext')}>
                                        {[t(personal ? 'stats.mine' : 'stats.household'), currency,
                                            ...(panel === 'compare' ? [] : [panel === 'forecast' ? t('stats.forecastFromToday', { date: today }) : `${data.current.from} – ${to}`])].map((value) => (
                                            <span key={value} className="rounded-full bg-emerald-50 px-3 py-1.5 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{value}</span>
                                        ))}
                                    </div>
                                    <PremiumReports
                                        key={panel}
                                        scope={scope}
                                        data={data}
                                        tool={panel}
                                        to={to}
                                        today={today}
                                        onCategory={(category, periods) => setPanel({ category, periods })}
                                    />
                                </div>
                            )}
                        </AverioDialog>
                    )}
                </>
            )}
        </section>
    );
}
