import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { addDays, addMonths, format, parseISO, startOfMonth } from 'date-fns';
import type { StatisticsCategory, StatisticsOverview, StatisticsTotals } from '../../shared/api/generated';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { AverioLogo } from '../../shared/components/branding/AverioLogo';
import { AverioField, AverioInput, AverioSelect } from '../../shared/components/ui/AverioFormControls';
import {
    formatDecimalAmount,
    normalizeBalanceInput,
    subtractDecimalAmounts,
    sumDecimalAmounts,
} from '../../shared/money/decimalAmount';
import { getCategoryDisplayName } from '../transactions/categoryLocalization';
import { reports, reportsApi, type ReportScope } from './reportQueries';
import { baselineMonths, changes, net, projectedBalances } from './reportMath';
import { ReportHeading, ReportStatus } from './ReportParts';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';

export type PremiumTool = 'review' | 'forecast' | 'trueCost' | 'compare' | 'scenario' | 'export';
type Props = {
    scope: ReportScope;
    data: StatisticsOverview;
    tool: PremiumTool;
    to: string;
    today: string;
    onCategory: (c: StatisticsCategory, periods: { from: string; to: string }[]) => void;
};
const iso = (d: Date) => format(d, 'yyyy-MM-dd');
function useMoney(currency: string) {
    const { i18n } = useTranslation();
    return (v: string) => formatDecimalAmount(v, currency, i18n.language);
}
function Figures({ rows }: { rows: [string, string][] }) {
    return (
        <dl className="grid gap-2">
            {rows.map(([key, value]) => (
                <div
                    key={key}
                    className="flex flex-wrap justify-between gap-2 border-b border-slate-200 py-1 dark:border-slate-700"
                >
                    <dt>{key}</dt>
                    <dd className="font-semibold tabular-nums">{value}</dd>
                </div>
            ))}
        </dl>
    );
}
export function PremiumReports(p: Props) {
    switch (p.tool) {
        case 'forecast':
            return <Forecast {...p} />;
        case 'compare':
            return <Comparison {...p} />;
        case 'scenario':
            return <Scenario {...p} />;
        case 'export':
            return <ExportReport {...p} />;
        default:
            return <Review {...p} />;
    }
}
function Review({ scope, data, to, tool, onCategory }: Props) {
    const { t } = useTranslation();
    const money = useMoney(scope.currency);
    const [usual, setUsual] = useState(false);
    const q = useQuery(reports.review(scope, to));
    if (!q.isSuccess) return <ReportStatus error={q.isError} retry={() => void q.refetch()} />;
    if (tool === 'trueCost')
        return (
            <div className="grid gap-4">
                <ReportHeading title={t('stats.moneyBack')} help={t('stats.recoveryHelp')} />
                {!q.data.recoveries.length && (
                    <div className="grid justify-items-center gap-3 py-5 text-center">
                        <span aria-hidden="true" className="rounded-2xl bg-slate-900 p-3"><AverioLogo className="h-10 w-auto" /></span>
                        <h4 className="font-bold text-slate-900 dark:text-slate-100">{t('stats.noRecoveriesTitle')}</h4>
                        <p>{t('stats.noClaims')}</p>
                        <Link className="min-h-11 font-semibold text-primary-700 underline dark:text-primary-300" to="/app/money-back">{t('moneyBack.title')}</Link>
                    </div>
                )}
                {q.data.recoveries.map((r) => (
                    <AverioCard className="grid gap-3" key={r.transactionId}>
                        <Link
                            className="font-bold underline"
                            to="/app/transactions"
                            search={{ transaction: r.transactionId }}
                        >
                            {r.description}
                        </Link>
                        <Figures
                            rows={[
                                [t('stats.paid'), money(r.paid)],
                                [t('stats.received'), money(r.received)],
                                [t('stats.costNow'), money(subtractDecimalAmounts(r.paid, r.received))],
                                [t('stats.outstanding'), money(r.outstanding)],
                                [
                                    t('stats.costLater'),
                                    money(
                                        subtractDecimalAmounts(
                                            subtractDecimalAmounts(r.paid, r.received),
                                            r.outstanding,
                                        ),
                                    ),
                                ],
                            ]}
                        />
                    </AverioCard>
                ))}
            </div>
        );
    const baseline = usual ? q.data.typical : data.previous;
    const drivers = changes(data.current.categories, baseline.categories);
    const change = subtractDecimalAmounts(data.current.expenses, baseline.expenses);
    const title = (c: StatisticsCategory) => (c.id ? getCategoryDisplayName(c, t) : t('stats.boundary'));
    const largest = drivers.slice(0, 3);
    const remainder = subtractDecimalAmounts(change, sumDecimalAmounts(largest.map((x) => x.delta)));
    return (
        <div className="grid gap-4">
            <p className="text-xl font-bold text-slate-900 dark:text-slate-100">
                {t(change === '0' ? 'stats.stable' : Number(change) > 0 ? 'stats.increased' : 'stats.decreased', {
                    amount: money(change.replace('-', '')),
                })}
            </p>
            <div>
                <div className="flex items-center gap-1">
                    <label htmlFor="review-baseline" className="text-sm font-semibold">{t('stats.compareWith')}</label>
                    <InfoPopover label={t('stats.compareWith')}>{t('stats.sixHelp')}</InfoPopover>
                </div>
                <AverioSelect id="review-baseline" value={usual ? 'avg' : 'prev'} onChange={(e) => setUsual(e.target.value === 'avg')}>
                    <option value="prev">{t('stats.previous')}</option>
                    <option value="avg">{t('stats.six')}</option>
                </AverioSelect>
            </div>
            <p className="text-sm">{t('stats.comparisonPeriod')}: {baseline.from} – {baseline.to}</p>
            {largest.length > 0 && (
                <AverioCard>
                    <ReportHeading title={t('stats.drivers')} />
                    {largest.map(({ category, delta }) => (
                        <button
                            key={category.id ?? 'boundary'}
                            className="flex min-h-11 w-full items-center justify-between gap-2 border-b border-slate-200 text-start font-semibold text-primary-700 underline focus-visible:outline-2 focus-visible:outline-primary-500 dark:border-slate-700 dark:text-primary-300"
                            onClick={() => onCategory(category, [data.current, ...(usual ? baselineMonths(to) : [data.previous])])}
                        >
                            <span>{title(category)}</span>
                            <span className="tabular-nums">{money(delta)}</span>
                        </button>
                    ))}
                    {remainder !== '0' && <Figures rows={[[t('stats.other'), money(remainder)]]} />}
                </AverioCard>
            )}
            {largest.length === 0 && remainder !== '0' && <Figures rows={[[t('stats.other'), money(remainder)]]} />}
        </div>
    );
}
function Forecast({ scope, today }: Props) {
    const { t } = useTranslation();
    const money = useMoney(scope.currency);
    const [days, setDays] = useState(30),
        [chosen, setChosen] = useState(''),
        [estimate, setEstimate] = useState('0'),
        [include, setInclude] = useState(false);
    const q = useQuery(reports.forecast(scope, today, days));
    if (!q.isSuccess) return <ReportStatus error={q.isError} retry={() => void q.refetch()} />;
    const account = q.data.find((a) => a.id === chosen) ?? q.data[0];
    if (!account) return (
        <div className="grid justify-items-center gap-3 py-5 text-center">
            <span aria-hidden="true" className="rounded-2xl bg-slate-900 p-3"><AverioLogo className="h-10 w-auto" /></span>
            <h3 className="font-bold text-slate-900 dark:text-slate-100">{t('stats.noForecastAccountsTitle')}</h3>
            <p>{t('stats.noAccounts')}</p>
            <Link className="min-h-11 font-semibold text-primary-700 underline dark:text-primary-300" to="/app/accounts">{t('navigation.accounts')}</Link>
        </div>
    );
    const dates = Array.from({ length: days }, (_, n) => iso(addDays(parseISO(today), n + 1)));
    const daily = normalizeBalanceInput(estimate);
    const valid = !include || (daily !== null && Number(daily) >= 0);
    const series = projectedBalances(account.balance, dates, account.entries, include && valid ? daily! : '0');
    const low = series.reduce((a, b) => (Number(subtractDecimalAmounts(b.balance, a.balance)) < 0 ? b : a), {
        day: today,
        balance: account.balance,
    });
    const values = [Number(account.balance), ...series.map((d) => Number(d.balance))];
    const min = Math.min(...values),
        max = Math.max(...values);
    return (
        <div className="grid gap-4">
            <div className="flex items-center gap-1">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">{t('stats.forecastSettings')}</h3>
                <InfoPopover label={t('stats.forecast')}>{t('stats.forecastHelp')}</InfoPopover>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
                <AverioField>
                    {t('stats.account')}
                    <AverioSelect value={account.id} onChange={(e) => setChosen(e.target.value)}>
                        {q.data.map((a) => (
                            <option key={a.id} value={a.id}>
                                {a.name}
                            </option>
                        ))}
                    </AverioSelect>
                </AverioField>
                <AverioField>
                    {t('stats.horizon')}
                    <AverioSelect value={days} onChange={(e) => setDays(Number(e.target.value))}>
                        {[30, 60, 90].map((d) => (
                            <option key={d} value={d}>
                                {t('stats.days', { n: d })}
                            </option>
                        ))}
                    </AverioSelect>
                </AverioField>
            </div>
            <label className="flex min-h-11 items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />{' '}
                {t('stats.estimate')}
            </label>
            {include && (
                <AverioField>
                    {t('stats.daily')} · {scope.currency}
                    <AverioInput inputMode="decimal" value={estimate} onChange={(e) => setEstimate(e.target.value)} />
                </AverioField>
            )}
            {valid ? (
                <>
                    <AverioCard>
                        <dl className="grid gap-3 sm:grid-cols-3">
                            {[
                                [t('stats.start'), today, money(account.balance)],
                                [t('stats.low'), low.day, money(low.balance)],
                                [t('stats.end'), dates.at(-1), money(series.at(-1)!.balance)],
                            ].map(([label, day, value]) => (
                                <div key={label} className="min-w-0">
                                    <dt className="text-sm text-slate-600 dark:text-slate-300">{label} · {day}</dt>
                                    <dd className="break-words text-lg font-bold tabular-nums">{value}</dd>
                                </div>
                            ))}
                        </dl>
                        <svg
                            viewBox="0 0 400 90"
                            preserveAspectRatio="none"
                            className="mt-4 h-28 w-full text-emerald-500"
                            aria-hidden="true"
                        >
                            <polyline
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                points={values
                                    .map((v, i) => 2 + (i * 396) / days + ',' + (86 - ((v - min) / (max - min || 1)) * 80))
                                    .join(' ')}
                            />
                        </svg>
                    </AverioCard>
                </>
            ) : (
                <p role="alert">{t('stats.amountError')}</p>
            )}
            <h3 className="font-bold text-slate-900 dark:text-slate-100">{t('stats.scheduled')}</h3>
            {account.entries.some((entry) => entry.day <= today) && (
                <p role="status" className="text-sm text-amber-800 dark:text-amber-200">{t('stats.pendingForecast')}</p>
            )}
            {account.entries.length ? (
                account.entries.map((e, i) => (
                    <div key={i} className="flex flex-wrap justify-between gap-2 border-b border-slate-200 py-2 text-sm dark:border-slate-700">
                        <span className="min-w-0 break-words">
                            {e.day} · {e.name}
                        </span>
                        <b className="tabular-nums text-slate-900 dark:text-slate-100">{money(e.amount)}</b>
                    </div>
                ))
            ) : (
                <p>{t('stats.noScheduled')}</p>
            )}
        </div>
    );
}
type StoredComparison = { a: string; b: string; c: string; d: string; category: string; name: string };
function validRange(a: string, b: string) {
    return (
        /^\d{4}-\d{2}-\d{2}$/.test(a) &&
        /^\d{4}-\d{2}-\d{2}$/.test(b) &&
        a >= '0002-01-01' &&
        a <= b &&
        Date.parse(b) - Date.parse(a) <= 1096 * 86400000
    );
}
function Comparison({ scope, data, to }: Props) {
    const { t } = useTranslation();
    const money = useMoney(scope.currency);
    const key = ['averio-statistics', scope.userId, scope.householdId, scope.currency, scope.personal].join(':');
    const [saved, setSaved] = useState<StoredComparison[]>(() => {
        try {
            const list: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
            return Array.isArray(list)
                ? list.filter(
                      (x) =>
                          x &&
                          typeof x.name === 'string' &&
                          typeof x.category === 'string' &&
                          validRange(x.a, x.b) &&
                          validRange(x.c, x.d),
                  )
                : [];
        } catch {
            return [];
        }
    });
    const [spec, set] = useState<StoredComparison>({
        a: data.current.from,
        b: to,
        c: data.previous.from,
        d: data.previous.to,
        category: 'all',
        name: '',
    });
    const [storageFailed, setStorageFailed] = useState(false);
    const valid = validRange(spec.a, spec.b) && validRange(spec.c, spec.d);
    const left = useQuery({ ...reports.comparison(scope, spec.a, spec.b), enabled: valid });
    const right = useQuery({ ...reports.comparison(scope, spec.c, spec.d), enabled: valid });
    const cats = new Map(
        [...(left.data?.categories ?? []), ...(right.data?.categories ?? [])].map((c) => [c.id ?? 'boundary', c]),
    );
    const amount = (p: StatisticsTotals) =>
        spec.category === 'all'
            ? p.expenses
            : (p.categories.find((c) => (c.id ?? 'boundary') === spec.category)?.amount ?? '0');
    function save() {
        const entry = { ...spec, name: spec.name.trim() };
        if (!entry.name) return;
        const next = [entry, ...saved.filter((s) => s.name !== entry.name)];
        try {
            localStorage.setItem(key, JSON.stringify(next));
            setSaved(next);
            setStorageFailed(false);
        } catch {
            setStorageFailed(true);
        }
    }
    return (
        <div className="grid gap-3">
            {saved.length > 0 && (
                <AverioField>
                    {t('stats.saved')}
                    <AverioSelect
                        value=""
                        onChange={(e) => {
                            const s = saved[Number(e.target.value)];
                            if (s) set(s);
                        }}
                    >
                        <option value="">{t('stats.choose')}</option>
                        {saved.map((s, i) => (
                            <option key={s.name} value={i}>
                                {s.name}
                            </option>
                        ))}
                    </AverioSelect>
                </AverioField>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
                {([
                    ['periodA', ['a', 'b']],
                    ['periodB', ['c', 'd']],
                ] as const).map(([period, fields]) => (
                    <AverioCard key={period}>
                        <fieldset className="grid min-w-0 gap-3">
                            <legend className="font-bold">{t('stats.' + period)}</legend>
                            {fields.map((k) => (
                                <AverioField key={k}>
                                    {t('stats.range' + k.toUpperCase())}
                                    <AverioInput
                                        type="date"
                                        value={spec[k]}
                                        onChange={(e) => set({ ...spec, [k]: e.target.value })}
                                    />
                                </AverioField>
                            ))}
                        </fieldset>
                    </AverioCard>
                ))}
            </div>
            {!valid ? (
                <p role="alert">{t('stats.rangeError')}</p>
            ) : !left.isSuccess || !right.isSuccess ? (
                <ReportStatus
                    error={left.isError || right.isError}
                    retry={() => {
                        void left.refetch();
                        void right.refetch();
                    }}
                />
            ) : (
                <>
                    <AverioField>
                        {t('stats.categories')}
                        <AverioSelect
                            value={spec.category}
                            onChange={(e) => set({ ...spec, category: e.target.value })}
                        >
                            <option value="all">{t('stats.all')}</option>
                            {[...cats].map(([id, c]) => (
                                <option key={id} value={id}>
                                    {c.id ? getCategoryDisplayName(c, t) : t('stats.boundary')}
                                </option>
                            ))}
                            {spec.category !== 'all' && !cats.has(spec.category) && (
                                <option value={spec.category}>{t('stats.noItems')}</option>
                            )}
                        </AverioSelect>
                    </AverioField>
                    <AverioCard>
                        <dl className="grid gap-3 sm:grid-cols-3">
                            {([
                                [t('stats.periodA'), money(amount(left.data))],
                                [t('stats.periodB'), money(amount(right.data))],
                                [t('stats.difference'), money(subtractDecimalAmounts(amount(left.data), amount(right.data)))],
                            ]).map(([label, value]) => (
                                <div key={label} className="min-w-0">
                                    <dt className="text-sm text-slate-600 dark:text-slate-300">{label}</dt>
                                    <dd className="break-words text-lg font-bold tabular-nums">{value}</dd>
                                </div>
                            ))}
                        </dl>
                    </AverioCard>
                    <AverioField>
                        {t('stats.reportName')}
                        <AverioInput
                            maxLength={70}
                            value={spec.name}
                            onChange={(e) => set({ ...spec, name: e.target.value })}
                        />
                    </AverioField>
                    <AverioButton disabled={!spec.name.trim()} onClick={save}>
                        {t('stats.saveComparison')}
                    </AverioButton>
                    {storageFailed && <p role="alert">{t('stats.storeError')}</p>}
                </>
            )}
        </div>
    );
}
function Scenario({ data, scope, to }: Props) {
    const { t, i18n } = useTranslation();
    const money = useMoney(scope.currency);
    const goals = data.goals.filter((g) => g.target && g.balance !== null);
    const [chosen, setChosen] = useState(''),
        [proposal, setProposal] = useState('');
    const goal = goals.find((g) => g.accountId === chosen) ?? goals[0];
    if (!goal) return <p>{t('stats.noGoals')}</p>;
    const remaining = subtractDecimalAmounts(goal.target!, goal.balance!);
    const proposed = normalizeBalanceInput(proposal);
    const finish = (monthly: string) => {
        if (Number(remaining) <= 0) return t('stats.reached');
        if (Number(monthly) <= 0) return '—';
        const periods = Math.ceil(Number(remaining) / Number(monthly));
        if (periods > 1200) return t('stats.overCentury');
        return addMonths(startOfMonth(parseISO(to)), periods).toLocaleDateString(i18n.language, {
            month: 'long',
            year: 'numeric',
        });
    };
    return (
        <div className="grid gap-3">
            <AverioField>
                {t('stats.goal')}
                <AverioSelect value={goal.accountId} onChange={(e) => setChosen(e.target.value)}>
                    {goals.map((g) => (
                        <option key={g.accountId} value={g.accountId}>
                            {g.name}
                        </option>
                    ))}
                </AverioSelect>
            </AverioField>
            <Figures
                rows={[
                    [t('stats.target'), money(goal.target!)],
                    [t('stats.balance'), money(goal.balance!)],
                    [t('stats.atCurrent') + ' · ' + money(goal.contributions), finish(goal.contributions)],
                ]}
            />
            <AverioField>
                {t('stats.trial')} · {scope.currency}
                <AverioInput inputMode="decimal" value={proposal} onChange={(e) => setProposal(e.target.value)} />
            </AverioField>
            {proposed && Number(proposed) >= 0 ? (
                <Figures rows={[[t('stats.projected'), finish(proposed)]]} />
            ) : proposal ? (
                <p role="alert">{t('stats.amountError')}</p>
            ) : null}
        </div>
    );
}
function ExportReport({ scope, data, to }: Props) {
    const { t } = useTranslation(),
        cache = useQueryClient();
    const [printError, setPrintError] = useState(false);
    const toggle = useMutation({
        mutationFn: (enabled: boolean) =>
            reportsApi.apiV1HouseholdsHouseholdIdStatisticsReviewReminderPut({
                householdId: scope.householdId,
                enabled,
            }),
        onSuccess: () => cache.invalidateQueries({ queryKey: ['statistics', scope.userId, scope.householdId] }),
    });
    const review = changes(data.current.categories, data.previous.categories);
    const label = (c: StatisticsCategory) => (c.id ? getCategoryDisplayName(c, t) : t('stats.boundary'));
    const rows: string[][] = [
        [t('stats.month'), data.current.from + ' – ' + to],
        [t('stats.scope'), t(scope.personal ? 'stats.mine' : 'stats.household')],
        [t('categorySpending.currency'), scope.currency],
        [t('stats.income'), data.current.income],
        [t('stats.expenses'), data.current.expenses],
        [t('stats.net'), net(data.current)],
        [t('stats.received'), data.received],
        [t('stats.outstanding'), data.outstanding],
        ...data.current.categories.map((c) => [label(c), c.amount]),
        [t('stats.review'), data.previous.from + ' – ' + data.previous.to],
        ...review.map((r) => [label(r.category), r.delta]),
    ];
    function csv() {
        const cell = (s: string) =>
            '"' +
            s.replace(/^([\s]*[=+@-])/, (v) => (/^-\d+(\.\d+)?$/.test(s) ? v : "'" + v)).replaceAll('"', '""') +
            '"';
        const blob = new Blob(['\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], {
            type: 'text/csv;charset=utf-8',
        });
        const url = URL.createObjectURL(blob),
            a = document.createElement('a');
        a.href = url;
        a.download = 'averio-' + to + '-' + scope.currency + '.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    function print() {
        const w = window.open('', '_blank');
        if (!w) {
            setPrintError(true);
            return;
        }
        w.opener = null;
        w.document.title = 'Averio · ' + t('stats.review');
        const h = w.document.createElement('h1');
        h.textContent = w.document.title;
        w.document.body.append(h);
        const table = w.document.createElement('table');
        w.document.body.append(table);
        for (const row of rows) {
            const tr = table.insertRow();
            for (const cell of row) tr.insertCell().textContent = cell;
        }
        w.document.close();
        w.focus();
        w.print();
    }
    return (
        <div className="grid gap-4">
            <AverioCard className="grid gap-3">
                <h3 className="font-bold">{t('stats.exportActions')}</h3>
                <div className="flex flex-wrap gap-2">
                    <AverioButton onClick={csv}>{t('stats.csv')}</AverioButton>
                    <AverioButton onClick={print}>{t('stats.print')}</AverioButton>
                </div>
                {printError && <p role="alert">{t('stats.printError')}</p>}
            </AverioCard>
            <AverioCard>
                <h3 className="font-bold">{t('stats.reminders')}</h3>
                <label className="flex min-h-11 items-center gap-2">
                    <input
                        type="checkbox"
                        checked={data.reviewReminder}
                        disabled={toggle.isPending}
                        onChange={(e) => toggle.mutate(e.target.checked)}
                    />
                    {t('stats.reminder')}
                </label>
                {toggle.isError && <p role="alert">{t('errors.genericDescription')}</p>}
            </AverioCard>
        </div>
    );
}
