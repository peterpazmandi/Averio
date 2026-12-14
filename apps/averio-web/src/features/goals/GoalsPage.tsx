import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useInfiniteQuery, useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { StatisticsGoal } from '../../shared/api/generated';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioField, AverioInput } from '../../shared/components/ui/AverioFormControls';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';
import { formatDecimalAmount, normalizeBalanceInput } from '../../shared/money/decimalAmount';
import { reports, reportsApi, reportKeys } from '../statistics/reportQueries';
import { transferApi, transferKeys } from '../transfers/transferQueries';

const currencies = ['EUR', 'USD', 'HUF'] as const;
type Props = { userId: string; householdId: string };
type Cursor = { cursorDate: string; cursorCreatedAt: string; cursorId: string } | null;

function GoalCard({ goal, currency, personal, today, userId, householdId }: Props & {
    goal: StatisticsGoal; currency: string; personal: boolean; today: string;
}) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const [target, setTarget] = useState(goal.target ?? '');
    const [date, setDate] = useState(goal.targetDate ?? '');
    const [editing, setEditing] = useState(false);
    const money = (value: string) => formatDecimalAmount(value, currency, i18n.language);
    const refresh = async () => {
        await Promise.all([
            cache.invalidateQueries({ queryKey: reportKeys.household(userId, householdId) }),
            cache.invalidateQueries({ queryKey: transferKeys.all(userId, householdId) }),
        ]);
    };
    const save = useMutation({
        mutationFn: (next: string | null) => reportsApi.apiV1HouseholdsHouseholdIdStatisticsGoalsAccountIdPut({
            householdId, accountId: goal.accountId,
            savingsTargetRequest: { target: next, targetDate: next && date ? date : null, version: goal.version },
        }),
        onSuccess: async () => { await refresh(); setEditing(false); },
    });
    const link = useMutation({
        mutationFn: ({ id, version, linked }: { id: string; version: string; linked: boolean }) =>
            linked
                ? reportsApi.apiV1HouseholdsHouseholdIdStatisticsGoalsAccountIdContributionsTransferIdDelete({ householdId, accountId: goal.accountId, transferId: id, version })
                : reportsApi.apiV1HouseholdsHouseholdIdStatisticsGoalsAccountIdContributionsTransferIdPut({ householdId, accountId: goal.accountId, transferId: id, goalContributionRequest: { version } }),
        onSuccess: refresh,
    });
    const transfers = useInfiniteQuery({
        queryKey: [...transferKeys.all(userId, householdId), 'goal', goal.accountId],
        enabled: Boolean(goal.target && goal.canEdit),
        initialPageParam: null as Cursor,
        queryFn: ({ pageParam, signal }) => transferApi.apiV1HouseholdsHouseholdIdTransfersGet({
            householdId, accountId: goal.accountId, pageSize: 100, ...(pageParam ?? {}),
        }, { signal }),
        getNextPageParam: (last): Cursor | undefined => {
            const row = last.items.at(-1);
            return last.hasMore && row ? { cursorDate: row.occurredOn, cursorCreatedAt: row.createdAt, cursorId: row.id } : undefined;
        },
    });
    const candidates = transfers.data?.pages.flatMap(page => page.items).filter(row =>
        row.destination?.accountId === goal.accountId && row.source !== null && row.canModify && !row.isVoided
        && (!row.goalAccountId || row.goalAccountId === goal.accountId)) ?? [];
    const saved = Math.max(0, Number(goal.balance ?? '0'));
    const savedAmount = goal.balance && !goal.balance.startsWith('-') ? goal.balance : '0';
    const progress = goal.target ? Math.min(100, Math.max(0, saved / Number(goal.target) * 100)) : 0;
    const done = goal.remaining === '0';
    const overdue = Boolean(goal.targetDate && goal.targetDate < today && !done);
    return (
        <AverioCard className="space-y-4">
            <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300"><ConceptIcon name="goals" /></span>
                <div className="min-w-0 flex-1"><h2 className="break-words font-bold">{goal.name}</h2>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{t(personal ? 'goals.private' : 'goals.household')} · {currency}</span>
                </div>
                {goal.canEdit && <AverioButton onClick={() => { setEditing(!editing); setTarget(goal.target ?? ''); setDate(goal.targetDate ?? ''); }}>
                    {t(goal.target ? 'goals.edit' : 'goals.setTarget')}
                </AverioButton>}
            </div>
            {goal.target ? <>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                    <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.saved')}</dt><dd className="font-bold tabular-nums">{money(savedAmount)}</dd></div>
                    <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.remaining')}</dt><dd className="font-bold tabular-nums">{goal.remaining ? money(goal.remaining) : '—'}</dd></div>
                    <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.target')}</dt><dd className="font-bold tabular-nums">{money(goal.target)}</dd></div>
                </dl>
                <div role="progressbar" aria-label={t('goals.progress')} aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}
                    className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700">
                    <div className="h-full rounded-full bg-primary-500" style={{ width: `${progress}%` }} />
                </div>
                <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-600 dark:text-slate-300">
                    <span>{done ? t('goals.completed') : overdue ? t('goals.overdue') : goal.targetDate
                        ? t('goals.due', { date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(goal.targetDate + 'T00:00:00Z')) })
                        : t('goals.noDeadline')}</span>
                    <span>{goal.monthlyRequired !== null && goal.monthlyRequired !== undefined && !done
                        ? t('goals.monthly', { amount: money(goal.monthlyRequired) }) : null}</span>
                </div>
                {goal.canEdit && <div className="border-t border-slate-200 pt-3 dark:border-slate-700">
                    <h3 className="flex items-center gap-1 font-semibold">{t('goals.contributions')}
                        <InfoPopover label={t('goals.contributions')}>{t('goals.contributionHelp')}</InfoPopover></h3>
                    <p className="text-sm text-slate-600 dark:text-slate-300">{t('goals.linkedTotal', { amount: money(goal.linkedContributions ?? '0') })}</p>
                    {transfers.isError && <p role="alert">{t('goals.loadError')}</p>}
                    <div className="mt-2 grid gap-2">
                        {candidates.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-2 text-sm dark:border-slate-700">
                            <span>{row.occurredOn} · {row.source?.accountName} → {row.destination?.accountName} · {money(String(row.destination?.amount ?? 0))}</span>
                            <AverioButton disabled={link.isPending} onClick={() => link.mutate({ id: row.id, version: row.updatedAt, linked: row.goalAccountId === goal.accountId })}>
                                {t(row.goalAccountId === goal.accountId ? 'goals.removeContribution' : 'goals.linkContribution')}
                            </AverioButton>
                        </div>)}
                    </div>
                    {transfers.isSuccess && !candidates.length && !transfers.hasNextPage && <p className="mt-2 text-sm text-slate-500">{t('goals.noTransfers')}</p>}
                    {transfers.hasNextPage && <AverioButton className="mt-2" disabled={transfers.isFetchingNextPage} onClick={() => void transfers.fetchNextPage()}>{t('goals.more')}</AverioButton>}
                    {link.isError && <p role="alert" className="text-red-600">{t('goals.linkError')}</p>}
                </div>}
            </> : !editing && <p className="text-sm text-slate-600 dark:text-slate-300">{t('goals.noTarget')}</p>}
            {editing && <form className="grid gap-3 border-t border-slate-200 pt-3 dark:border-slate-700" onSubmit={event => {
                event.preventDefault();
                const next = normalizeBalanceInput(target);
                if (next && Number(next) > 0) save.mutate(next);
            }}>
                <AverioField>{t('goals.target')} · {currency}<AverioInput inputMode="decimal" value={target} onChange={event => setTarget(event.target.value)} /></AverioField>
                <div className="grid gap-2"><div className="flex items-center gap-1 text-[13px] font-semibold">
                    <label htmlFor={`goal-date-${goal.accountId}`}>{t('goals.targetDate')}</label>
                    <InfoPopover label={t('goals.targetDate')}>{t('goals.dateHelp')}</InfoPopover></div>
                    <AverioInput id={`goal-date-${goal.accountId}`} type="date" value={date} onChange={event => setDate(event.target.value)} /></div>
                {save.isError && <p role="alert" className="text-red-600">{t('goals.saveError')}</p>}
                <div className="flex flex-wrap gap-2"><AverioButton type="submit" variant="primary" disabled={save.isPending || !normalizeBalanceInput(target) || Number(normalizeBalanceInput(target)) <= 0}>{t('goals.save')}</AverioButton>
                    {goal.target && <AverioButton disabled={save.isPending} onClick={() => save.mutate(null)}>{t('goals.removeTarget')}</AverioButton>}</div>
            </form>}
        </AverioCard>
    );
}

export function GoalsPage({ userId, householdId }: Props) {
    const { t } = useTranslation();
    const today = new Date().toISOString().slice(0, 10);
    const queries = useQueries({ queries: currencies.flatMap(currency => [false, true].map(personal =>
        reports.goals({ userId, householdId, currency, personal }, today))) });
    const householdIds = new Set(queries.flatMap((query, index) => index % 2 === 0 ? query.data?.map(goal => goal.accountId) ?? [] : []));
    const goals = queries.flatMap((query, index) => (query.data ?? []).filter(goal => index % 2 === 0 || !householdIds.has(goal.accountId))
        .map(goal => ({ goal, currency: currencies[Math.floor(index / 2)], personal: index % 2 === 1 })));
    return <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="flex items-center gap-1 text-2xl font-bold">{t('goals.title')}
            <InfoPopover label={t('goals.title')}>{t('goals.subtitle')}</InfoPopover></h1></div>
            <Link to="/app/accounts" className="rounded-xl bg-primary-600 px-4 py-2.5 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500">{t('goals.addAccount')}</Link>
        </header>
        {queries.some(query => query.isPending) ? <p role="status">{t('common.status.loading')}</p>
            : queries.some(query => query.isError) ? <AverioCard><p role="alert">{t('goals.loadError')}</p><AverioButton onClick={() => queries.forEach(query => void query.refetch())}>{t('goals.retry')}</AverioButton></AverioCard>
            : goals.length ? <div className="grid gap-4 md:grid-cols-2">{goals.map(({ goal, currency, personal }) =>
                <GoalCard key={goal.accountId} goal={goal} currency={currency} personal={personal} today={today} userId={userId} householdId={householdId} />)}</div>
                : <AverioCard className="grid justify-items-center gap-3 py-10 text-center"><ConceptIcon name="goals" /><h2 className="font-bold">{t('goals.emptyTitle')}</h2>
                    <p>{t('goals.empty')}</p><Link to="/app/accounts" className="font-semibold text-primary-700 underline dark:text-primary-300">{t('goals.addAccount')}</Link></AverioCard>}
    </main>;
}
