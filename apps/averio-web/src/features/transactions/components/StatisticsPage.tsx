import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { format, parseISO } from 'date-fns';
import { AverioCard } from '../../../shared/components/ui/AverioCard';
import { AverioButton } from '../../../shared/components/ui/AverioButton';
import { AverioDialog } from '../../../shared/components/ui/AverioDialog';
import { AverioField, AverioInput, AverioSelect } from '../../../shared/components/ui/AverioFormControls';
import { InfoPopover } from '../../../shared/components/ui/InfoPopover';
import { ConceptIcon, type ConceptIconName } from '../../../shared/components/concept/ConceptIcon';
import { formatDecimalAmount, subtractDecimalAmounts } from '../../../shared/money/decimalAmount';
import { householdQueries } from '../../household/householdQueries';
import { getCategoryDisplayName } from '../categoryLocalization';
import { reports } from '../../statistics/reportQueries';
import { changes, net, reportEnd, savingsRate } from '../../statistics/reportMath';
import { CategoryEntries, GoalEditor, ReportHeading, ReportStatus } from '../../statistics/ReportParts';
import { PremiumReports, type PremiumTool } from '../../statistics/PremiumReports';
import type { StatisticsCategory, StatisticsTotals } from '../../../shared/api/generated';

export type StatisticsFilters = { month?: string; reportCurrency?: string; personal?: boolean };
type Props = {
    userId: string;
    householdId: string;
    filters: StatisticsFilters;
    onFilter: (filters: StatisticsFilters) => void;
};
type Panel = PremiumTool | 'settings' | 'upgrade' | 'figures' | StatisticsCategory;

function MetricTrend({ values }: { values: (number | null)[] }) {
    const points = values.filter((value): value is number => value !== null);
    if (points.length < 2) return null;
    const min = Math.min(...points),
        max = Math.max(...points);
    const line = values
        .map((v, i) =>
            v === null
                ? ''
                : (i === 0 || values[i - 1] === null ? 'M' : 'L') +
                  (2 + (i * 60) / (values.length - 1)) +
                  ' ' +
                  (21 - ((v - min) / (max - min || 1)) * 18),
        )
        .join(' ');
    return (
        <svg
            className="h-6 w-16 shrink-0 text-primary-600 dark:text-primary-300"
            viewBox="0 0 64 24"
            aria-hidden="true"
        >
            <path d={line} fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
    );
}

export function StatisticsPage({ userId, householdId, filters, onFilter }: Props) {
    const { t, i18n } = useTranslation();
    const [panel, setPanel] = useState<Panel | null>(null);
    const today = format(new Date(), 'yyyy-MM-dd');
    const month = filters.month ?? today.slice(0, 7);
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
    const panelTitle = typeof panel === 'object' && panel ? name(panel) : panel ? t('stats.' + panel) : '';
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
            {
                label: 'goals',
                icon: 'goals',
                value: money(current.contributions),
                delta: signed(subtractDecimalAmounts(current.contributions, previous.contributions)),
            },
        );
    }
    const tools: PremiumTool[] = ['review', 'forecast', 'trueCost', 'compare', 'scenario', 'export'];
    const section = 'grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]';
    const hasData =
        data &&
        (data.current.categories.length > 0 ||
            data.current.income !== '0' ||
            data.current.expenses !== '0' ||
            data.current.contributions !== '0');
    const peak = Math.max(1, ...(data?.trend.flatMap((p) => [Number(p.income), Number(p.expenses)]) ?? []));
    return (
        <section className="grid min-w-0 gap-5">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h2
                        id="statistics-title"
                        aria-label={t('transactionManagement.statistics')}
                        className="flex items-center gap-1 text-3xl font-bold tracking-tight"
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
                <div className="flex flex-wrap gap-2 print:hidden">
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
                                )
                                    changeFilters({ month: e.target.value });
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
            </header>
            {query.isError ? (
                <ReportStatus error retry={() => void query.refetch()} />
            ) : !data ? (
                <ReportStatus />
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
                                <div className="flex flex-wrap items-end justify-between gap-1">
                                    <span className="text-xs text-slate-600 dark:text-slate-300">
                                        {m.delta} · {date(data.previous.from, { month: 'short' })}
                                    </span>
                                    <MetricTrend
                                        values={data.trend
                                            .slice(-6)
                                            .map((p) =>
                                                m.label === 'rate'
                                                    ? savingsRate(p)
                                                    : Number(
                                                          m.label === 'goals'
                                                              ? p.contributions
                                                              : m.label === 'income'
                                                                ? p.income
                                                                : p.expenses,
                                                      ),
                                            )}
                                    />
                                </div>
                            </AverioCard>
                        ))}
                    </div>
                    <div className={section}>
                        <div className="min-w-0 rounded-[17px] border-l-[3px] border-primary-500 bg-[#132b35] p-5 text-white">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <h3 className="text-xl font-bold">{t('stats.cash')}</h3>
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
                                {t('transactionManagement.net')}{' '}
                                <b className="text-xl text-white">{signed(net(data.current))}</b>
                            </p>
                            <div className="grid grid-cols-12 gap-px border-b border-slate-500">
                                {data.trend.map((p) => {
                                    const h = (amount: string) => (Number(amount) / peak) * 85;
                                    return (
                                        <button
                                            type="button"
                                            key={p.from}
                                            aria-pressed={p.from === data.current.from}
                                            aria-label={
                                                range(p) +
                                                ', ' +
                                                t('stats.income') +
                                                ' ' +
                                                money(p.income) +
                                                ', ' +
                                                t('stats.expenses') +
                                                ' ' +
                                                money(p.expenses)
                                            }
                                            className="min-w-0 rounded-t px-px py-1 text-center hover:bg-white/10 focus-visible:outline-2 aria-pressed:bg-white/15"
                                            onClick={() => changeFilters({ month: p.from.slice(0, 7) })}
                                        >
                                            <svg
                                                viewBox="0 0 22 90"
                                                preserveAspectRatio="none"
                                                className="h-24 w-full"
                                                aria-hidden="true"
                                            >
                                                <rect
                                                    x="3"
                                                    y={90 - h(p.income)}
                                                    width="7"
                                                    height={h(p.income)}
                                                    rx="2"
                                                    fill="#53ddb1"
                                                />
                                                <rect
                                                    x="12"
                                                    y={90 - h(p.expenses)}
                                                    width="7"
                                                    height={h(p.expenses)}
                                                    rx="2"
                                                    fill="#a9a0e3"
                                                />
                                            </svg>
                                            <span className="block overflow-hidden text-[9px] sm:text-xs">
                                                {date(p.from, { month: 'short' })}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                            <button
                                className="mt-2 min-h-11 text-sm font-semibold text-emerald-200 underline"
                                onClick={() => setPanel('figures')}
                            >
                                {t('stats.figures')}
                            </button>
                        </div>
                        <AverioCard>
                            <ReportHeading title={t('stats.drivers')} help={t('stats.changeHelp')} />
                            {drivers.length === 0 && <p>{t('stats.stable')}</p>}
                            {drivers.slice(0, 3).map(({ category, delta }) => (
                                <button
                                    key={category.id ?? 'boundary'}
                                    onClick={() => setPanel(category)}
                                    className="flex min-h-11 w-full items-center justify-between gap-3 border-b border-slate-200 text-start dark:border-slate-700"
                                >
                                    <span>{name(category)}</span>
                                    <b>{signed(delta)}</b>
                                </button>
                            ))}
                            <AverioButton
                                className="mt-3"
                                onClick={() => setPanel(data.premium ? 'review' : 'upgrade')}
                            >
                                <ConceptIcon name="statistics" />
                                {t('stats.review')}
                                {!data.premium && ' · Premium'}
                            </AverioButton>
                        </AverioCard>
                    </div>
                    <div className={section}>
                        <AverioCard>
                            <ReportHeading title={t('stats.categories')} help={t('stats.grossHelp')} />
                            {!hasData && (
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
                            {[...data.current.categories]
                                .sort((a, b) => Number(b.amount) - Number(a.amount))
                                .map((c) => (
                                    <button
                                        className="flex min-h-12 w-full items-center justify-between gap-2 border-b border-slate-200 text-start dark:border-slate-700"
                                        key={c.id ?? 'boundary'}
                                        onClick={() => setPanel(c)}
                                    >
                                        <span className="min-w-0 flex-1">{name(c)}</span>
                                        <svg
                                            className="hidden h-2 w-20 shrink-0 text-emerald-500 sm:block"
                                            viewBox="0 0 100 8"
                                            aria-hidden="true"
                                        >
                                            <rect width="100" height="8" rx="4" fill="currentColor" opacity=".14" />
                                            <rect
                                                width={Math.min(
                                                    100,
                                                    (100 * Number(c.amount)) / Number(data.current.expenses),
                                                )}
                                                height="8"
                                                rx="4"
                                                fill="currentColor"
                                            />
                                        </svg>
                                        <span className="text-end">
                                            <b>{money(c.amount)}</b>
                                            <small className="block text-slate-600 dark:text-slate-300">
                                                {rate((Number(c.amount) / Number(data.current.expenses)) * 100)}
                                            </small>
                                        </span>
                                    </button>
                                ))}
                        </AverioCard>
                        <AverioCard>
                            <ReportHeading title={t('stats.goals')} help={t('stats.goalHelp')} />
                            {data.goals
                                .filter((g) => g.target)
                                .map((g) => (
                                    <div key={g.accountId} className="flex justify-between gap-2 py-1">
                                        <span>{g.name}</span>
                                        <b>{money(g.contributions)}</b>
                                    </div>
                                ))}
                            <AverioButton onClick={() => setPanel('settings')}>{t('stats.settings')}</AverioButton>
                            <div className="mt-4 border-t border-slate-200 pt-2 dark:border-slate-700">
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
                            </div>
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
                    {data.premium && (
                        <AverioCard>
                            <ReportHeading title={t('stats.planning')} />
                            <div className="grid gap-2 sm:grid-cols-3">
                                {tools.map((tool) => (
                                    <AverioButton key={tool} onClick={() => setPanel(tool)}>
                                        {t('stats.' + tool)}
                                    </AverioButton>
                                ))}
                            </div>
                        </AverioCard>
                    )}
                    {panel !== null && (
                        <AverioDialog
                            open
                            title={panelTitle}
                            closeLabel={t('common.actions.close')}
                            onDismiss={() => setPanel(null)}
                        >
                            {typeof panel === 'object' ? (
                                panel.id ? (
                                    <CategoryEntries scope={scope} id={panel.id} from={data.current.from} to={to} />
                                ) : (
                                    <p>{t('stats.boundaryHelp')}</p>
                                )
                            ) : panel === 'settings' ? (
                                <GoalEditor scope={scope} goals={data.goals} done={() => setPanel(null)} />
                            ) : panel === 'figures' ? (
                                <div className="overflow-auto">
                                    <table className="w-full text-start text-sm">
                                        <thead>
                                            <tr>
                                                {['month', 'income', 'expenses', 'net'].map((k) => (
                                                    <th key={k} className="p-1 text-start">
                                                        {t('stats.' + k)}
                                                    </th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {data.trend.map((p) => (
                                                <tr key={p.from}>
                                                    {[
                                                        date(p.from, { month: 'short', year: 'numeric' }),
                                                        money(p.income),
                                                        money(p.expenses),
                                                        money(net(p)),
                                                    ].map((v, i) => (
                                                        <td key={i} className="p-1">
                                                            {v}
                                                        </td>
                                                    ))}
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            ) : panel === 'upgrade' ? (
                                <p>{t('stats.premiumHelp')}</p>
                            ) : (
                                <PremiumReports
                                    key={panel}
                                    scope={scope}
                                    data={data}
                                    tool={panel}
                                    to={to}
                                    today={today}
                                    onCategory={setPanel}
                                />
                            )}
                        </AverioDialog>
                    )}
                </>
            )}
        </section>
    );
}
