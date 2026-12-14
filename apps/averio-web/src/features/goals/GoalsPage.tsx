import { useState } from 'react';
import { format } from 'date-fns';
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioField, AverioInput, AverioSelect, AverioTextarea } from '../../shared/components/ui/AverioFormControls';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';
import { formatDecimalAmount, normalizeBalanceInput } from '../../shared/money/decimalAmount';
import { accountsQueries } from '../accounts/api/accountsQueries';
import { getTransactions } from '../transactions/api/transactionApi';
import { transactionQueryKeys } from '../transactions/api/transactionQueries';
import { transferApi, transferKeys } from '../transfers/transferQueries';
import { goalApi, type Goal, type GoalInput } from './goalQueries';
import { reports, reportsApi, reportKeys } from '../statistics/reportQueries';
import type { StatisticsGoal } from '../../shared/api/generated';

type Props = { userId: string; householdId: string };
type Cursor = { cursorDate: string; cursorCreatedAt: string; cursorId: string } | null;

function GoalForm({ householdId, goal, onDone }: { householdId: string; goal?: Goal; onDone: () => void }) {
    const { t } = useTranslation();
    const cache = useQueryClient();
    const [name, setName] = useState(goal?.name ?? '');
    const [description, setDescription] = useState(goal?.description ?? '');
    const [currency, setCurrency] = useState(goal?.currency ?? 'EUR');
    const [target, setTarget] = useState(goal?.targetAmount ?? '');
    const [date, setDate] = useState(goal?.targetDate ?? '');
    const [personal, setPersonal] = useState(Boolean(goal?.ownerHouseholdMemberId));
    const save = useMutation({
        mutationFn: async (input: GoalInput) => {
            if (goal) await goalApi.update(householdId, goal.id, input);
            else await goalApi.create(householdId, input);
        },
        onSuccess: async () => { await cache.invalidateQueries({ queryKey: ['goals'] }); onDone(); },
    });
    return <form className="grid gap-3 border-t border-slate-200 pt-4 dark:border-slate-700" onSubmit={event => {
        event.preventDefault();
        const amount = normalizeBalanceInput(target);
        if (amount && Number(amount) > 0) save.mutate({ name, description: description || null,
            currency, targetAmount: amount, targetDate: date || null, personal, version: goal?.version });
    }}>
        <AverioField>{t('goals.name')}<AverioInput required maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder={t('goals.nameExample')} /></AverioField>
        <AverioField>{t('goals.description')}<AverioTextarea maxLength={500} value={description} onChange={event => setDescription(event.target.value)} /></AverioField>
        <div className="grid gap-3 sm:grid-cols-2">
            <AverioField>{t('goals.target')}<AverioInput required inputMode="decimal" value={target} onChange={event => setTarget(event.target.value)} /></AverioField>
            <AverioField>{t('goals.currency')}<AverioSelect disabled={Boolean(goal)} value={currency} onChange={event => setCurrency(event.target.value)}><option>EUR</option><option>USD</option><option>HUF</option></AverioSelect></AverioField>
        </div>
        <AverioField>{t('goals.targetDate')}<AverioInput type="date" value={date} onChange={event => setDate(event.target.value)} /></AverioField>
        {!goal && <AverioField>{t('goals.visibility')}<AverioSelect value={personal ? 'personal' : 'household'} onChange={event => setPersonal(event.target.value === 'personal')}>
            <option value="household">{t('goals.household')}</option><option value="personal">{t('goals.private')}</option>
        </AverioSelect></AverioField>}
        {save.isError && <p role="alert" className="text-red-600">{t('goals.saveError')}</p>}
        <div className="flex flex-wrap gap-2"><AverioButton type="submit" variant="primary" disabled={save.isPending || !name.trim() || !normalizeBalanceInput(target)}>{t('goals.save')}</AverioButton>
            <AverioButton onClick={onDone}>{t('goals.cancel')}</AverioButton></div>
    </form>;
}

function GoalCard({ goal, today, userId, householdId }: Props & { goal: Goal; today: string }) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const [editing, setEditing] = useState(false);
    const [showTransfers, setShowTransfers] = useState(false);
    const [showPurchases, setShowPurchases] = useState(false);
    const [accountId, setAccountId] = useState('');
    const [amount, setAmount] = useState('');
    const [purchaseAmounts, setPurchaseAmounts] = useState<Record<string, string>>({});
    const money = (value: string) => formatDecimalAmount(value, goal.currency, i18n.language);
    const refresh = async () => Promise.all([
        cache.invalidateQueries({ queryKey: ['goals', userId, householdId] }),
        cache.invalidateQueries({ queryKey: transferKeys.all(userId, householdId) }),
        cache.invalidateQueries({ queryKey: transactionQueryKeys.all(userId, householdId) }),
    ]);
    const accounts = useQuery(accountsQueries.list(userId, householdId));
    const availability = useQuery(goalApi.accounts(userId, householdId));
    const eligible = (accounts.data ?? []).filter(a => a.status === 'Active' && a.currency === goal.currency
        && availability.data?.some(item => item.accountId === a.id)
        && (goal.ownerHouseholdMemberId ? a.visibility === 'Private'
            && a.owners.some(o => o.householdMemberId === goal.ownerHouseholdMemberId)
            : a.visibility === 'Household'));
    const allocation = useMutation({
        mutationFn: () => goalApi.allocate(householdId, goal.id, accountId, normalizeBalanceInput(amount) ?? ''),
        onSuccess: async () => { await refresh(); setAmount(''); },
    });
    const unallocate = useMutation({ mutationFn: (id: string) => goalApi.unallocate(householdId, goal.id, id), onSuccess: refresh });
    const changeTransfer = useMutation({
        mutationFn: ({ id, version, linked }: { id: string; version: string; linked: boolean }) => linked
            ? goalApi.unlink(householdId, goal.id, id, version) : goalApi.link(householdId, goal.id, id, version),
        onSuccess: refresh,
    });
    const purchase = useMutation({
        mutationFn: ({ id, version, value }: { id: string; version: string; value: string }) =>
            goalApi.purchase(householdId, goal.id, id, value, version), onSuccess: refresh,
    });
    const unpurchase = useMutation({ mutationFn: (id: string) => goalApi.unpurchase(householdId, goal.id, id), onSuccess: refresh });
    const remove = useMutation({ mutationFn: () => goalApi.remove(householdId, goal), onSuccess: refresh });
    const transfers = useInfiniteQuery({
        queryKey: [...transferKeys.all(userId, householdId), 'goal-picker', goal.id], enabled: showTransfers,
        initialPageParam: null as Cursor,
        queryFn: ({ pageParam, signal }) => transferApi.apiV1HouseholdsHouseholdIdTransfersGet({ householdId, pageSize: 100, ...(pageParam ?? {}) }, { signal }),
        getNextPageParam: (last): Cursor | undefined => {
            const row = last.items.at(-1);
            return last.hasMore && row ? { cursorDate: row.occurredOn, cursorCreatedAt: row.createdAt, cursorId: row.id } : undefined;
        },
    });
    const candidates = transfers.data?.pages.flatMap(page => page.items).filter(row => row.canModify && !row.isVoided
        && row.source && row.destination && row.destination.currency === goal.currency && row.occurredOn <= today
        && eligible.some(account => account.id === row.destination?.accountId)
        && (!row.goalAccountId || goal.linkedTransferIds.includes(row.id))) ?? [];
    const expenses = useInfiniteQuery({
        queryKey: [...transactionQueryKeys.all(userId, householdId), 'goal-purchases', goal.id], enabled: showPurchases,
        initialPageParam: null as Cursor,
        queryFn: ({ pageParam, signal }) => getTransactions(householdId, { kind: 'Expense', pageSize: 100, ...(pageParam ?? {}) }, signal),
        getNextPageParam: (last): Cursor | undefined => {
            const row = last.items.at(-1);
            return last.hasMore && row ? { cursorDate: row.occurredOn, cursorCreatedAt: row.createdAt, cursorId: row.id } : undefined;
        },
    });
    const purchaseRows = expenses.data?.pages.flatMap(page => page.items).filter(row => row.canModify && row.currency === goal.currency
        && row.status === 'Posted' && eligible.some(account => account.id === row.accountId)
        && !goal.purchases.some(p => p.transactionId === row.id)) ?? [];
    const progress = Math.min(100, Math.max(0, Number(goal.saved) / Number(goal.targetAmount) * 100));
    const done = Number(goal.remaining) <= 0;
    const overdue = Boolean(goal.targetDate && goal.targetDate < today && !done);
    return <AverioCard className="space-y-4">
        <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300"><ConceptIcon name="goals" /></span>
            <div className="min-w-0 flex-1"><h2 className="break-words font-bold">{goal.name}</h2><p className="text-xs text-slate-500 dark:text-slate-400">{goal.description ?? t(goal.ownerHouseholdMemberId ? 'goals.private' : 'goals.household')}</p></div>
            <span className="rounded-lg bg-primary-50 px-2 py-1 text-xs text-primary-700 dark:bg-primary-900/30 dark:text-primary-300">{t(goal.ownerHouseholdMemberId ? 'goals.private' : 'goals.household')}</span>
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.saved')}</dt><dd className="font-bold tabular-nums">{money(goal.saved)}</dd></div>
            <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.remaining')}</dt><dd className="font-bold tabular-nums">{money(goal.remaining)}</dd></div>
            <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.target')}</dt><dd className="font-bold tabular-nums">{money(goal.targetAmount)}</dd></div>
        </dl>
        <div role="progressbar" aria-label={t('goals.progress')} aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700"><div className="h-full rounded-full bg-primary-500" style={{ width: `${progress}%` }} /></div>
        <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-600 dark:text-slate-300"><span>{done ? t('goals.completed') : overdue ? t('goals.overdue') : goal.targetDate
            ? t('goals.due', { date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(goal.targetDate + 'T00:00:00Z')) }) : t('goals.noDeadline')}</span>
            {goal.monthlyRequired && !done && <span>{t('goals.monthly', { amount: money(goal.monthlyRequired) })}</span>}</div>
        <p className="text-sm text-slate-600 dark:text-slate-300">{t('goals.available', { amount: money(goal.available) })} · {t('goals.spent', { amount: money(goal.spent) })}</p>
        {goal.underfunded && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">{t('goals.underfunded')}</p>}
        <form className="grid gap-2 border-t border-slate-200 pt-3 dark:border-slate-700" onSubmit={event => { event.preventDefault(); allocation.mutate(); }}>
            <h3 className="font-semibold">{t('goals.allocate')}</h3>
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <AverioField>{t('goals.account')}<AverioSelect required value={accountId} onChange={event => setAccountId(event.target.value)}><option value="">{t('goals.chooseAccount')}</option>{eligible.map(a => <option key={a.id} value={a.id}>{a.name} · {t('goals.unallocated', { amount: money(availability.data?.find(item => item.accountId === a.id)?.available ?? '0') })}</option>)}</AverioSelect></AverioField>
                <AverioField>{t('goals.amount')}<AverioInput required inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></AverioField>
                <AverioButton type="submit" variant="primary" className="self-end" disabled={allocation.isPending || !accountId || !normalizeBalanceInput(amount)}>{t('goals.allocate')}</AverioButton>
            </div>
            {allocation.isError && <p role="alert" className="text-red-600">{t('goals.allocationError')}</p>}
            {availability.isError && <p role="alert" className="text-red-600">{t('goals.loadError')}</p>}
        </form>
        {!!goal.allocations.length && <div className="space-y-2"><h3 className="font-semibold">{t('goals.allocations')}</h3>{goal.allocations.map(a => <div key={a.id} className="flex items-center justify-between gap-2 text-sm"><span>{a.accountName} · {money(a.amount)}</span>{a.canModify && <AverioButton disabled={unallocate.isPending} onClick={() => unallocate.mutate(a.id)}>{t('goals.removeAllocation')}</AverioButton>}</div>)}</div>}
        <div className="flex flex-wrap gap-2"><AverioButton onClick={() => setShowTransfers(!showTransfers)}>{t('goals.linkTransfer')}</AverioButton>
            {done && <AverioButton onClick={() => setShowPurchases(!showPurchases)}>{t('goals.linkPurchase')}</AverioButton>}
            <AverioButton onClick={() => setEditing(!editing)}>{t('goals.edit')}</AverioButton>
            <AverioButton variant="danger" disabled={remove.isPending} onClick={() => { if (window.confirm(t('goals.deleteConfirm'))) remove.mutate(); }}>{t('goals.delete')}</AverioButton></div>
        {editing && <GoalForm householdId={householdId} goal={goal} onDone={() => setEditing(false)} />}
        {showTransfers && <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700"><h3 className="flex items-center gap-1 font-semibold">{t('goals.contributions')}<InfoPopover label={t('goals.contributions')}>{t('goals.contributionHelp')}</InfoPopover></h3>
            {transfers.isError && <p role="alert">{t('goals.loadError')}</p>}
            {candidates.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700"><span>{row.occurredOn} · {row.source?.accountName} → {row.destination?.accountName} · {money(String(row.destination?.amount ?? 0))}</span>
                <AverioButton disabled={changeTransfer.isPending} onClick={() => changeTransfer.mutate({ id: row.id, version: row.updatedAt, linked: goal.linkedTransferIds.includes(row.id) })}>{t(goal.linkedTransferIds.includes(row.id) ? 'goals.removeContribution' : 'goals.linkContribution')}</AverioButton></div>)}
            {transfers.isSuccess && !candidates.length && !transfers.hasNextPage && <p className="text-sm text-slate-500">{t('goals.noTransfers')}</p>}
            {transfers.hasNextPage && <AverioButton disabled={transfers.isFetchingNextPage} onClick={() => void transfers.fetchNextPage()}>{t('goals.more')}</AverioButton>}
            {changeTransfer.isError && <p role="alert" className="text-red-600">{t('goals.linkError')}</p>}
        </div>}
        {!!goal.purchases.length && <div className="space-y-2"><h3 className="font-semibold">{t('goals.purchases')}</h3>{goal.purchases.map(p => <div key={p.transactionId} className="flex items-center justify-between gap-2 text-sm"><span>{p.occurredOn} · {p.description} · {p.isActive ? money(p.amount) : t('goals.inactivePurchase')}</span><AverioButton disabled={unpurchase.isPending} onClick={() => unpurchase.mutate(p.transactionId)}>{t('goals.unlinkPurchase')}</AverioButton></div>)}</div>}
        {showPurchases && <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700"><p className="text-sm text-slate-600 dark:text-slate-300">{t('goals.purchaseHelp')}</p>
            {expenses.isError && <p role="alert">{t('goals.loadError')}</p>}
            {purchaseRows.map(row => <div key={row.id} className="grid gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700 sm:grid-cols-[1fr_8rem_auto] sm:items-end"><span>{row.occurredOn} · {row.description} · {money(row.amount)}</span>
                <AverioField>{t('goals.amount')}<AverioInput inputMode="decimal" value={purchaseAmounts[row.id] ?? row.amount} onChange={event => setPurchaseAmounts(current => ({ ...current, [row.id]: event.target.value }))} /></AverioField>
                <AverioButton disabled={purchase.isPending || !normalizeBalanceInput(purchaseAmounts[row.id] ?? row.amount)} onClick={() => purchase.mutate({ id: row.id, version: row.updatedAt, value: normalizeBalanceInput(purchaseAmounts[row.id] ?? row.amount) ?? '' })}>{t('goals.linkPurchase')}</AverioButton></div>)}
            {expenses.hasNextPage && <AverioButton disabled={expenses.isFetchingNextPage} onClick={() => void expenses.fetchNextPage()}>{t('goals.more')}</AverioButton>}
            {purchase.isError && <p role="alert" className="text-red-600">{t('goals.purchaseError')}</p>}
        </div>}
        {remove.isError || unallocate.isError || unpurchase.isError ? <p role="alert" className="text-red-600">{t('goals.saveError')}</p> : null}
    </AverioCard>;
}

function LegacyAccountTarget({ goal, currency, householdId, userId }: Props & { goal: StatisticsGoal; currency: string }) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const [editing, setEditing] = useState(false);
    const [target, setTarget] = useState(goal.target ?? '');
    const [date, setDate] = useState(goal.targetDate ?? '');
    const money = (value: string) => formatDecimalAmount(value, currency, i18n.language);
    const save = useMutation({ mutationFn: (next: string | null) => reportsApi.apiV1HouseholdsHouseholdIdStatisticsGoalsAccountIdPut({
        householdId, accountId: goal.accountId,
        savingsTargetRequest: { target: next, targetDate: next && date ? date : null, version: goal.version },
    }), onSuccess: async () => {
        await cache.invalidateQueries({ queryKey: reportKeys.household(userId, householdId) });
        setEditing(false);
    } });
    return <AverioCard className="space-y-3"><h3 className="font-bold">{goal.name}</h3>
        <p className="text-sm">{t('goals.saved')}: {money(goal.balance ?? '0')} · {t('goals.remaining')}: {money(goal.remaining ?? '0')} · {t('goals.target')}: {money(goal.target ?? '0')}</p>
        <p className="text-xs text-slate-500">{goal.targetDate ?? t('goals.noDeadline')}</p>
        {goal.canEdit && <AverioButton onClick={() => setEditing(!editing)}>{t('goals.edit')}</AverioButton>}
        {editing && <form className="grid gap-2" onSubmit={event => {
            event.preventDefault(); const value = normalizeBalanceInput(target);
            if (value) save.mutate(value);
        }}><AverioField>{t('goals.target')}<AverioInput inputMode="decimal" value={target} onChange={event => setTarget(event.target.value)} /></AverioField>
            <AverioField>{t('goals.targetDate')}<AverioInput type="date" value={date} onChange={event => setDate(event.target.value)} /></AverioField>
            <div className="flex flex-wrap gap-2"><AverioButton type="submit" variant="primary" disabled={save.isPending || !normalizeBalanceInput(target)}>{t('goals.save')}</AverioButton>
                <AverioButton disabled={save.isPending} onClick={() => save.mutate(null)}>{t('goals.removeTarget')}</AverioButton></div>
            {save.isError && <p role="alert" className="text-red-600">{t('goals.saveError')}</p>}
        </form>}
    </AverioCard>;
}

function LegacyAccountTargets({ userId, householdId, today }: Props & { today: string }) {
    const { t } = useTranslation();
    const currencies = ['EUR', 'USD', 'HUF'] as const;
    const queries = useQueries({ queries: currencies.flatMap(currency => [false, true].map(personal =>
        reports.goals({ userId, householdId, currency, personal }, today))) });
    const seen = new Set<string>();
    const existing = queries.flatMap((query, index) => (query.data ?? []).filter(goal => {
        if (!goal.target || seen.has(goal.accountId)) return false;
        seen.add(goal.accountId); return true;
    }).map(goal => ({ goal, currency: currencies[Math.floor(index / 2)] })));
    if (!existing.length) return null;
    return <section className="space-y-3 border-t border-slate-200 pt-5 dark:border-slate-700">
        <h2 className="text-lg font-bold">{t('goals.legacyTitle')}</h2><p className="text-sm text-slate-600 dark:text-slate-300">{t('goals.legacyHelp')}</p>
        <div className="grid gap-4 md:grid-cols-2">{existing.map(({ goal, currency }) => <LegacyAccountTarget key={goal.accountId} goal={goal} currency={currency} userId={userId} householdId={householdId} />)}</div>
    </section>;
}

export function GoalsPage({ userId, householdId }: Props) {
    const { t } = useTranslation();
    const [creating, setCreating] = useState(false);
    const today = format(new Date(), 'yyyy-MM-dd');
    const query = useQuery(goalApi.list(userId, householdId, today));
    return <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="flex items-center gap-1 text-2xl font-bold">{t('goals.title')}<InfoPopover label={t('goals.title')}>{t('goals.subtitle')}</InfoPopover></h1><p className="text-sm text-slate-500 dark:text-slate-400">{t('goals.subtitle')}</p></div>
            <AverioButton variant="primary" onClick={() => setCreating(!creating)}>{t('goals.new')}</AverioButton></header>
        {creating && <AverioCard><GoalForm householdId={householdId} onDone={() => setCreating(false)} /></AverioCard>}
        {query.isPending ? <p role="status">{t('common.status.loading')}</p> : query.isError
            ? <AverioCard><p role="alert">{t('goals.loadError')}</p><AverioButton onClick={() => void query.refetch()}>{t('goals.retry')}</AverioButton></AverioCard>
            : query.data.length ? <div className="grid gap-4 md:grid-cols-2">{query.data.map(goal => <GoalCard key={goal.id} goal={goal} today={today} userId={userId} householdId={householdId} />)}</div>
                : <AverioCard className="grid justify-items-center gap-3 py-10 text-center"><ConceptIcon name="goals" /><h2 className="font-bold">{t('goals.emptyTitle')}</h2><p>{t('goals.empty')}</p><AverioButton variant="primary" onClick={() => setCreating(true)}>{t('goals.new')}</AverioButton></AverioCard>}
        <LegacyAccountTargets userId={userId} householdId={householdId} today={today} />
    </main>;
}
