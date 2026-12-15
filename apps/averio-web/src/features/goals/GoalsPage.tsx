import { useId, useState } from 'react';
import { format } from 'date-fns';
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AverioDialog } from '../../shared/components/ui/AverioDialog';
import { GoalSummary } from './GoalSummary';
import { GoalFundingDialog } from './GoalFundingDialog';
import { formatGoalAmount, formatGoalMonth } from './goalPresentation';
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
export type GoalTab = 'overview' | 'automation' | 'activity';
type Cursor = { cursorDate: string; cursorCreatedAt: string; cursorId: string } | null;

function GoalForm({ householdId, goal, onDone }: { householdId: string; goal?: Goal; onDone: () => void }) {
    const { t } = useTranslation();
    const cache = useQueryClient();
    const formId = useId();
    const plannedId = useId();
    const [name, setName] = useState(goal?.name ?? '');
    const [description, setDescription] = useState(goal?.description ?? '');
    const [currency, setCurrency] = useState(goal?.currency ?? 'EUR');
    const [target, setTarget] = useState(goal?.targetAmount ?? '');
    const [date, setDate] = useState(goal?.targetDate ?? '');
    const [planned, setPlanned] = useState(goal?.plannedMonthlyAmount ?? '');
    const [personal, setPersonal] = useState(Boolean(goal?.ownerHouseholdMemberId));
    const amount = normalizeBalanceInput(target);
    const plannedAmount = planned ? normalizeBalanceInput(planned) : null;
    const valid = Boolean(name.trim() && amount && Number(amount) > 0
        && (!planned || plannedAmount && Number(plannedAmount) > 0));
    const save = useMutation({
        mutationFn: async (input: GoalInput) => {
            if (goal) await goalApi.update(householdId, goal.id, input);
            else await goalApi.create(householdId, input);
        },
        onSuccess: async () => { await cache.invalidateQueries({ queryKey: ['goals'] }); onDone(); },
    });
    return <AverioDialog open animated wide title={t(goal ? 'goals.edit' : 'goals.new')}
        closeLabel={t('goals.cancel')} onDismiss={onDone} busy={save.isPending}
        actions={<><AverioButton disabled={save.isPending} onClick={onDone}>{t('goals.cancel')}</AverioButton>
            <AverioButton type="submit" form={formId} variant="primary" disabled={save.isPending || !valid}>{t('goals.save')}</AverioButton></>}>
        <form id={formId} className="space-y-4" onSubmit={event => {
            event.preventDefault();
            if (valid && !save.isPending) save.mutate({ name, description: description || null, currency, targetAmount: amount!,
                targetDate: date || null, personal, version: goal?.version, plannedMonthlyAmount: plannedAmount });
        }}>
            <AverioCard className="space-y-4">
                <AverioField>{t('goals.name')}<AverioInput required maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder={t('goals.nameExample')} /></AverioField>
                <AverioField>{t('goals.description')}<AverioTextarea maxLength={500} value={description} onChange={event => setDescription(event.target.value)} /></AverioField>
                <div className="grid gap-4 sm:grid-cols-2">
                    <AverioField>{t('goals.target')}<AverioInput required inputMode="decimal" value={target} onChange={event => setTarget(event.target.value)} /></AverioField>
                    <AverioField>{t('goals.currency')}<AverioSelect disabled={Boolean(goal)} value={currency} onChange={event => setCurrency(event.target.value)}><option>EUR</option><option>USD</option><option>HUF</option></AverioSelect></AverioField>
                </div>
                {!goal && <AverioField>{t('goals.visibility')}<AverioSelect value={personal ? 'personal' : 'household'} onChange={event => setPersonal(event.target.value === 'personal')}>
                    <option value="household">{t('goals.household')}</option><option value="personal">{t('goals.private')}</option>
                </AverioSelect></AverioField>}
            </AverioCard>
            <AverioCard className="space-y-4">
                <h3 className="font-semibold">{t('goals.planning')}</h3>
                <AverioField>{t('goals.targetDate')}<AverioInput type="date" value={date} onChange={event => setDate(event.target.value)} /></AverioField>
                <div>
                    <div className="flex items-center gap-1"><AverioField htmlFor={plannedId}>{t('goals.plannedMonthly')}</AverioField><InfoPopover label={t('goals.plannedMonthly')}>{t('goals.plannedHelp')}</InfoPopover></div>
                    <AverioInput id={plannedId} inputMode="decimal" value={planned} onChange={event => setPlanned(event.target.value)} />
                </div>
            </AverioCard>
            {save.isError && <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.saveError')}</p>}
        </form>
    </AverioDialog>;
}

function GoalDeleteDialog({ goal, householdId, onDone, onDeleted }: {
    goal: Goal; householdId: string; onDone: () => void; onDeleted: () => void;
}) {
    const { t } = useTranslation();
    const cache = useQueryClient();
    const remove = useMutation({
        mutationFn: () => goalApi.remove(householdId, goal),
        onSuccess: async () => { await cache.invalidateQueries({ queryKey: ['goals'] }); onDeleted(); },
    });
    return <AverioDialog open animated title={t('goals.delete')} closeLabel={t('goals.cancel')}
        onDismiss={onDone} busy={remove.isPending}
        actions={<><AverioButton disabled={remove.isPending} onClick={onDone}>{t('goals.cancel')}</AverioButton>
            <AverioButton variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>{t('goals.delete')}</AverioButton></>}>
        <p className="mb-3 font-semibold">{goal.name}</p><p>{t('goals.deleteConfirm')}</p>
        {remove.isError && <p role="alert" className="mt-3 text-red-600 dark:text-red-400">{t('goals.saveError')}</p>}
    </AverioDialog>;
}

function GoalDetail({ goal, allGoals, today, userId, householdId, tab, onTab, onBack, onAllocate, onEdit, onDelete }: Props & {
    goal: Goal; allGoals: Goal[]; today: string; tab: GoalTab; onTab: (tab: GoalTab) => void;
    onBack: () => void; onAllocate: () => void; onEdit: () => void; onDelete: () => void;
}) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const tabsId = useId();
    const formId = useId();
    const [action, setAction] = useState<'move' | 'auto' | 'transfers' | 'purchases' | null>(null);
    const [releasing, setReleasing] = useState<Goal['allocations'][number] | null>(null);
    const [settlingPurchaseId, setSettlingPurchaseId] = useState<string | null>(null);
    const [purchaseAmounts, setPurchaseAmounts] = useState<Record<string, string>>({});
    const [purchaseFunding, setPurchaseFunding] = useState<Record<string, string>>({});
    const [moveAllocation, setMoveAllocation] = useState('');
    const [moveTarget, setMoveTarget] = useState('');
    const [moveAmount, setMoveAmount] = useState('');
    const [autoAccount, setAutoAccount] = useState('');
    const [autoAmount, setAutoAmount] = useState('');
    const [autoDay, setAutoDay] = useState(1);
    const showTransfers = action === 'transfers';
    const showPurchases = action === 'purchases';
    const showSettlements = settlingPurchaseId !== null;
    const settlingPurchase = goal.purchases.find(purchase => purchase.transactionId === settlingPurchaseId);
    const money = (value: string) => formatGoalAmount(value, goal.currency, i18n.language);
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
    const unallocate = useMutation({ mutationFn: (id: string) => goalApi.unallocate(householdId, goal.id, id),
        onSuccess: async () => { await refresh(); setReleasing(null); } });
    const move = useMutation({ mutationFn: () => goalApi.move(householdId, goal.id, moveTarget,
        moveAllocation, normalizeBalanceInput(moveAmount) ?? ''), onSuccess: async () => {
        await refresh(); setMoveAllocation(''); setMoveAmount(''); setMoveTarget(''); setAction(null);
    } });
    const autoRule = useMutation({ mutationFn: () => goalApi.autoRule(householdId, goal.id,
        autoAccount, normalizeBalanceInput(autoAmount) ?? '', autoDay), onSuccess: async () => {
        await refresh(); setAutoAccount(''); setAutoAmount(''); setAction(null);
    } });
    const pauseRule = useMutation({ mutationFn: (id: string) => goalApi.pauseRule(householdId, goal.id, id), onSuccess: refresh });
    const settlement = useMutation({ mutationFn: ({ purchaseId, transferId, version }: { purchaseId: string; transferId: string | null; version: string | null }) =>
        goalApi.settle(householdId, goal.id, purchaseId, transferId, version), onSuccess: async () => { await refresh(); setSettlingPurchaseId(null); } });
    const changeTransfer = useMutation({
        mutationFn: ({ id, version, linked }: { id: string; version: string; linked: boolean }) => linked
            ? goalApi.unlink(householdId, goal.id, id, version) : goalApi.link(householdId, goal.id, id, version),
        onSuccess: refresh,
    });
    const purchase = useMutation({
        mutationFn: ({ id, version, value, funding }: { id: string; version: string; value: string; funding: string }) =>
            goalApi.purchase(householdId, goal.id, id, value, version, funding), onSuccess: refresh,
    });
    const unpurchase = useMutation({ mutationFn: (id: string) => goalApi.unpurchase(householdId, goal.id, id), onSuccess: refresh });
    const transfers = useInfiniteQuery({
        queryKey: [...transferKeys.all(userId, householdId), 'goal-picker', goal.id], enabled: showTransfers || showSettlements,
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
        queryKey: [...transactionQueryKeys.all(userId, householdId), 'goal-purchases', goal.id], enabled: showPurchases || showSettlements,
        initialPageParam: null as Cursor,
        queryFn: ({ pageParam, signal }) => getTransactions(householdId, { kind: 'Expense', pageSize: 100, ...(pageParam ?? {}) }, signal),
        getNextPageParam: (last): Cursor | undefined => {
            const row = last.items.at(-1);
            return last.hasMore && row ? { cursorDate: row.occurredOn, cursorCreatedAt: row.createdAt, cursorId: row.id } : undefined;
        },
    });
    const purchaseRows = expenses.data?.pages.flatMap(page => page.items).filter(row => row.canModify && row.currency === goal.currency
        && row.status === 'Posted'
        && !goal.purchases.some(p => p.transactionId === row.id)) ?? [];
    const fundingAccounts = eligible.filter(account => Number(availability.data?.find(item => item.accountId === account.id)?.reserved ?? '0') > 0);
    const settlementTransfers = transfers.data?.pages.flatMap(page => page.items).filter(row => row.canModify && !row.isVoided
        && row.source?.accountId === settlingPurchase?.fundingAccountId
        && row.destination?.accountId === expenses.data?.pages.flatMap(page => page.items)
            .find(expense => expense.id === settlingPurchase?.transactionId)?.accountId) ?? [];
    const moveTargets = allGoals.filter(other => other.id !== goal.id && other.currency === goal.currency
        && Boolean(other.ownerHouseholdMemberId) === Boolean(goal.ownerHouseholdMemberId));
    const done = Number(goal.remaining) <= 0;
    const overview = tab === 'overview';
    const busy = move.isPending || autoRule.isPending || changeTransfer.isPending || purchase.isPending;
    const tabs = ['overview', 'automation', 'activity'] as const;
    const dismissAction = () => { setAction(null); move.reset(); autoRule.reset(); changeTransfer.reset(); purchase.reset(); };
    const actionTitle = action === 'move' ? 'goals.move' : action === 'auto' ? 'goals.createRule'
        : action === 'transfers' ? 'goals.linkTransfer' : 'goals.linkPurchase';
    const submitAction = action === 'move' || action === 'auto';
    const canMove = Boolean(moveAllocation && moveTarget && Number(normalizeBalanceInput(moveAmount) ?? 0) > 0);
    const canCreateRule = Boolean(autoAccount && Number(normalizeBalanceInput(autoAmount) ?? 0) > 0 && autoDay >= 1 && autoDay <= 28);
    return <div className="space-y-5">
        <AverioButton onClick={onBack}>{t('goals.back')}</AverioButton>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <GoalSummary goal={goal} today={today} onAllocate={onAllocate} onEdit={onEdit} onDelete={onDelete} />
            <AverioCard className="space-y-4" aria-label={t('goals.planning')}>
                <h2 className="flex items-center gap-1 font-bold" aria-label={t('goals.planning')}>{t('goals.planning')}<InfoPopover label={t('goals.planning')}>{t('goals.planHelp')}</InfoPopover></h2>
                {goal.description && <p className="break-words text-sm text-slate-600 dark:text-slate-300">{goal.description}</p>}
                <dl className="grid grid-cols-2 gap-4 text-sm">
                    <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.remaining')}</dt><dd className="mt-1 break-words font-bold tabular-nums">{money(goal.remaining)}</dd></div>
                    <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.monthlyLabel')}</dt><dd className="mt-1 break-words font-bold tabular-nums">{goal.monthlyRequired ? money(goal.monthlyRequired) : '—'}</dd></div>
                    <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.plannedLabel')}</dt><dd className="mt-1 break-words font-semibold">{goal.plannedMonthlyAmount ? money(goal.plannedMonthlyAmount) : '—'}</dd></div>
                    <div><dt className="text-slate-500 dark:text-slate-400">{t('goals.estimatedLabel')}</dt><dd className="mt-1 font-semibold">{goal.estimatedCompletion ? formatGoalMonth(goal.estimatedCompletion, i18n.language) : '—'}</dd></div>
                </dl>
                <AverioButton onClick={onEdit}>{t('goals.adjustPlan')}</AverioButton>
            </AverioCard>
        </div>
        {goal.underfunded && <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">{t('goals.underfunded')}</p>}
        <div role="tablist" aria-label={t('goals.detailSections')} className="flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            {tabs.map((item, index) => <button key={item} type="button" role="tab" id={tabsId + '-' + item}
                aria-controls={tabsId + '-panel'} aria-selected={tab === item} tabIndex={tab === item ? 0 : -1}
                className={'min-h-11 min-w-0 flex-1 rounded-lg px-2 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-primary-500 ' + (tab === item ? 'bg-white text-primary-800 shadow-sm dark:bg-slate-900 dark:text-primary-300' : 'text-slate-600 dark:text-slate-300')}
                onClick={() => onTab(item)} onKeyDown={event => {
                    const offsets: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, Home: -index, End: tabs.length - 1 - index };
                    const offset = offsets[event.key];
                    if (offset === undefined) return;
                    event.preventDefault();
                    const next = tabs[(index + offset + tabs.length) % tabs.length];
                    onTab(next);
                    document.getElementById(tabsId + '-' + next)?.focus();
                }}>{t('goals.tabs.' + item)}</button>)}
        </div>
        <div role="tabpanel" id={tabsId + '-panel'} aria-labelledby={tabsId + '-' + tab} tabIndex={0} className="space-y-5 focus-visible:outline-primary-500">
            {overview && <div className="grid items-start gap-5 lg:grid-cols-2">
                <AverioCard className="space-y-4">
                    <h2 className="font-bold">{t('goals.allocations')}</h2>
                    <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm"><span>{t('goals.available', { amount: money(goal.available) })}</span><span>{t('goals.spent', { amount: money(goal.spent) })}</span></div>
                    {accounts.isError || availability.isError ? <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.loadError')}</p> : null}
                    {goal.allocations.length ? <ul className="divide-y divide-slate-100 dark:divide-slate-800">{goal.allocations.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0"><p className="break-words text-sm font-semibold">{item.accountName}</p><p className="text-sm tabular-nums">{money(item.amount)}</p></div>
                        {item.canModify && <AverioButton onClick={() => setReleasing(item)}>{t('goals.removeAllocation')}</AverioButton>}
                    </li>)}</ul> : <p className="text-sm text-slate-500 dark:text-slate-400">{t('goals.noAllocations')}</p>}
                    <div className="flex flex-wrap gap-2">
                        <AverioButton onClick={() => setAction('transfers')}>{goal.linkedTransferIds.length
                            ? t('goals.manageTransfers', { count: goal.linkedTransferIds.length }) : t('goals.linkTransfer')}</AverioButton>
                        {goal.allocations.some(item => item.canModify) && moveTargets.length > 0 && <AverioButton onClick={() => setAction('move')}>{t('goals.move')}</AverioButton>}
                    </div>
                </AverioCard>
                {(done || goal.purchases.length > 0) && <AverioCard className="space-y-4">
                    <h2 className="flex items-center gap-1 font-bold" aria-label={t('goals.purchases')}>{t('goals.purchases')}<InfoPopover label={t('goals.purchases')}>{t('goals.purchaseHelp')}</InfoPopover></h2>
                    {done && <AverioButton onClick={() => setAction('purchases')}>{t('goals.linkPurchase')}</AverioButton>}
                    {goal.purchases.map(item => <div key={item.transactionId} className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                        <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="break-words font-semibold">{item.description}</span><span className="tabular-nums">{item.isActive ? money(item.amount) : t('goals.inactivePurchase')}</span></div>
                        {item.isActive && !item.settled && <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">{t('goals.pendingSettlement')}</p>}
                        <div className="flex flex-wrap gap-2">
                            {item.hasSettlement && <AverioButton disabled={settlement.isPending} onClick={() => settlement.mutate({ purchaseId: item.transactionId, transferId: null, version: null })}>{t('goals.unmatchTransfer')}</AverioButton>}
                            {item.isActive && !item.settled && <AverioButton onClick={() => setSettlingPurchaseId(item.transactionId)}>{t('goals.coverPurchase')}</AverioButton>}
                            <AverioButton disabled={unpurchase.isPending} onClick={() => unpurchase.mutate(item.transactionId)}>{t('goals.unlinkPurchase')}</AverioButton>
                        </div>
                    </div>)}
                    {unpurchase.isError || settlement.isError ? <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.saveError')}</p> : null}
                </AverioCard>}
            </div>}
            {tab === 'automation' && <AverioCard className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="flex items-center gap-1 font-bold" aria-label={t('goals.autoTitle')}>{t('goals.autoTitle')}<InfoPopover label={t('goals.autoTitle')}>{t('goals.autoHelp')}</InfoPopover></h2><AverioButton variant="primary" onClick={() => setAction('auto')}>{t('goals.createRule')}</AverioButton></div>
                {goal.autoRules.length ? <ul className="divide-y divide-slate-100 dark:divide-slate-800">{goal.autoRules.map(rule => <li key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                    <div className="min-w-0 space-y-1"><p className="break-words text-sm font-semibold">{t('goals.ruleSummary', { amount: money(rule.amount), account: accounts.data?.find(account => account.id === rule.accountId)?.name ?? t('goals.account'), day: rule.dayOfMonth })}</p>
                        {!rule.active && <p className="text-sm text-slate-500 dark:text-slate-400">{t('goals.rulePaused')}</p>}
                        {rule.active && rule.lastSkippedAt && <p className="text-sm text-amber-800 dark:text-amber-300">{t('goals.ruleSkipped')}</p>}
                    </div>{rule.active && <AverioButton disabled={pauseRule.isPending} onClick={() => pauseRule.mutate(rule.id)}>{t('goals.pauseRule')}</AverioButton>}
                </li>)}</ul> : <p className="text-sm text-slate-500 dark:text-slate-400">{t('goals.noRules')}</p>}
                {pauseRule.isError && <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.saveError')}</p>}
            </AverioCard>}
            {tab === 'activity' && <AverioCard className="space-y-4"><h2 className="font-bold">{t('goals.activity')}</h2>
                {goal.activity.length ? <ol className="divide-y divide-slate-100 dark:divide-slate-800">{goal.activity.map(item => <li key={item.id} className="grid gap-1 py-4 sm:grid-cols-[1fr_auto]">
                    <p className="break-words text-sm font-semibold">{t('goals.activityTypes.' + item.type, { defaultValue: item.type })}</p>
                    <span className="text-sm font-semibold tabular-nums">{money(item.amount)}</span>
                    <p className="break-words text-xs text-slate-500 dark:text-slate-400">{[item.accountName, item.relatedGoalName, item.actorName].filter(Boolean).join(' · ')}</p>
                    <time className="text-xs text-slate-500 dark:text-slate-400" dateTime={item.createdAt}>{new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(new Date(item.createdAt))}</time>
                </li>)}</ol> : <p className="text-sm text-slate-500 dark:text-slate-400">{t('goals.noActivity')}</p>}
            </AverioCard>}
        </div>
        {action && <AverioDialog open animated wide title={t(actionTitle)} closeLabel={t('goals.cancel')} onDismiss={dismissAction} busy={busy}
            actions={<><AverioButton disabled={busy} onClick={dismissAction}>{t('goals.cancel')}</AverioButton>
                {submitAction && <AverioButton type="submit" form={formId} variant="primary" disabled={busy || (action === 'move' ? !canMove : !canCreateRule)}>{t(actionTitle)}</AverioButton>}</>}>
            {action === 'move' && <form id={formId} className="space-y-4" onSubmit={event => { event.preventDefault(); if (canMove && !busy) move.mutate(); }}>
                <AverioField>{t('goals.fromAllocation')}<AverioSelect required value={moveAllocation} onChange={event => setMoveAllocation(event.target.value)}><option value="">{t('goals.chooseAllocation')}</option>{goal.allocations.filter(item => item.canModify).map(item => <option key={item.id} value={item.id}>{item.accountName} · {money(item.amount)}</option>)}</AverioSelect></AverioField>
                <AverioField>{t('goals.toGoal')}<AverioSelect required value={moveTarget} onChange={event => setMoveTarget(event.target.value)}><option value="">{t('goals.chooseGoal')}</option>{moveTargets.map(other => <option key={other.id} value={other.id}>{other.name}</option>)}</AverioSelect></AverioField>
                <AverioField>{t('goals.amount')}<AverioInput required inputMode="decimal" value={moveAmount} onChange={event => setMoveAmount(event.target.value)} /></AverioField>
                {move.isError && <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.moveError')}</p>}
            </form>}
            {action === 'auto' && <form id={formId} className="space-y-4" onSubmit={event => { event.preventDefault(); if (canCreateRule && !busy) autoRule.mutate(); }}>
                <div className="flex items-center gap-1"><span>{t('goals.autoTitle')}</span><InfoPopover label={t('goals.autoTitle')}>{t('goals.autoHelp')}</InfoPopover></div>
                <AverioField>{t('goals.account')}<AverioSelect required value={autoAccount} onChange={event => setAutoAccount(event.target.value)}><option value="">{t('goals.chooseAccount')}</option>{eligible.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</AverioSelect></AverioField>
                <AverioField>{t('goals.amount')}<AverioInput required inputMode="decimal" value={autoAmount} onChange={event => setAutoAmount(event.target.value)} /></AverioField>
                <AverioField>{t('goals.monthDay')}<AverioInput type="number" min="1" max="28" required value={autoDay} onChange={event => setAutoDay(Number(event.target.value))} /></AverioField>
                {autoRule.isError && <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.saveError')}</p>}
            </form>}
            {showTransfers && <div className="space-y-4">
                <div className="flex items-center gap-1"><span>{t('goals.contributions')}</span><InfoPopover label={t('goals.contributions')}>{t('goals.contributionHelp')}</InfoPopover></div>
                {transfers.isPending && <p role="status">{t('common.status.loading')}</p>}
                {transfers.isError && <p role="alert">{t('goals.loadError')}</p>}
                {candidates.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700"><div className="min-w-0 text-sm"><p className="break-words font-semibold">{row.source?.accountName} → {row.destination?.accountName}</p><p>{row.occurredOn} · {money(String(row.destination?.amount ?? 0))}</p></div>
                    <AverioButton disabled={changeTransfer.isPending} onClick={() => changeTransfer.mutate({ id: row.id, version: row.updatedAt, linked: goal.linkedTransferIds.includes(row.id) })}>{t(goal.linkedTransferIds.includes(row.id) ? 'goals.removeContribution' : 'goals.linkContribution')}</AverioButton></div>)}
                {transfers.isSuccess && !candidates.length && !transfers.hasNextPage && <p>{t('goals.noTransfers')}</p>}
                {transfers.hasNextPage && <AverioButton disabled={transfers.isFetchingNextPage} onClick={() => void transfers.fetchNextPage()}>{t('goals.more')}</AverioButton>}
                {changeTransfer.isError && <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.linkError')}</p>}
            </div>}
            {showPurchases && <div className="space-y-4">
                <div className="flex items-center gap-1"><span>{t('goals.purchases')}</span><InfoPopover label={t('goals.purchases')}>{t('goals.purchaseHelp')}</InfoPopover></div>
                {expenses.isPending && <p role="status">{t('common.status.loading')}</p>}
                {expenses.isError && <p role="alert">{t('goals.loadError')}</p>}
                {expenses.isSuccess && !purchaseRows.length && !expenses.hasNextPage && <p>{t('goals.noPurchases')}</p>}
                {purchaseRows.map(row => <AverioCard key={row.id} className="space-y-3">
                    <p className="break-words font-semibold">{row.description} · {money(row.amount)}</p><p className="text-xs">{row.occurredOn}</p>
                    <AverioField>{t('goals.amount')}<AverioInput inputMode="decimal" value={purchaseAmounts[row.id] ?? row.amount} onChange={event => setPurchaseAmounts(current => ({ ...current, [row.id]: event.target.value }))} /></AverioField>
                    <AverioField>{t('goals.fundingAccount')}<AverioSelect value={purchaseFunding[row.id] ?? ''} onChange={event => setPurchaseFunding(current => ({ ...current, [row.id]: event.target.value }))}><option value="">{t('goals.chooseAccount')}</option>{fundingAccounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</AverioSelect></AverioField>
                    <AverioButton variant="primary" disabled={purchase.isPending || !normalizeBalanceInput(purchaseAmounts[row.id] ?? row.amount) || !purchaseFunding[row.id]} onClick={() => purchase.mutate({ id: row.id, version: row.updatedAt, value: normalizeBalanceInput(purchaseAmounts[row.id] ?? row.amount) ?? '', funding: purchaseFunding[row.id] })}>{t('goals.linkPurchase')}</AverioButton>
                </AverioCard>)}
                {expenses.hasNextPage && <AverioButton disabled={expenses.isFetchingNextPage} onClick={() => void expenses.fetchNextPage()}>{t('goals.more')}</AverioButton>}
                {purchase.isError && <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.purchaseError')}</p>}
            </div>}
            {accounts.isError || availability.isError ? <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.loadError')}</p> : null}
        </AverioDialog>}
        {releasing && <AverioDialog open animated title={t('goals.removeAllocation')} closeLabel={t('goals.cancel')} onDismiss={() => { setReleasing(null); unallocate.reset(); }} busy={unallocate.isPending}
            actions={<><AverioButton disabled={unallocate.isPending} onClick={() => { setReleasing(null); unallocate.reset(); }}>{t('goals.cancel')}</AverioButton><AverioButton variant="primary" disabled={unallocate.isPending} onClick={() => unallocate.mutate(releasing.id)}>{t('goals.removeAllocation')}</AverioButton></>}>
            <p>{t('goals.releaseConfirm', { amount: money(releasing.amount), account: releasing.accountName })}</p>
            {unallocate.isError && <p role="alert" className="mt-3 text-red-600 dark:text-red-400">{t('goals.saveError')}</p>}
        </AverioDialog>}
        {settlingPurchase && <AverioDialog open animated wide title={t('goals.coverPurchase')} closeLabel={t('goals.cancel')} onDismiss={() => { setSettlingPurchaseId(null); settlement.reset(); }} busy={settlement.isPending}>
            <div className="space-y-4"><div className="flex items-center gap-1"><span>{settlingPurchase.description}</span><InfoPopover label={t('goals.coverPurchase')}>{t('goals.settlementHelp')}</InfoPopover></div>
                {transfers.isPending || expenses.isPending ? <p role="status">{t('common.status.loading')}</p> : null}
                {transfers.isError || expenses.isError ? <p role="alert">{t('goals.loadError')}</p> : null}
                {settlementTransfers.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700"><span>{row.occurredOn} · {row.source?.accountName} → {row.destination?.accountName} · {money(String(row.source?.amount ?? 0))}</span>
                        <AverioButton disabled={settlement.isPending} onClick={() => settlement.mutate({ purchaseId: settlingPurchase.transactionId, transferId: row.id, version: row.updatedAt })}>{t('goals.matchTransfer')}</AverioButton></div>)}
                {transfers.isSuccess && expenses.isSuccess && !settlementTransfers.length && !transfers.hasNextPage && !expenses.hasNextPage && <p>{t('goals.noTransfers')}</p>}
                {expenses.hasNextPage && <AverioButton disabled={expenses.isFetchingNextPage} onClick={() => void expenses.fetchNextPage()}>{t('goals.more')}</AverioButton>}
                {transfers.hasNextPage && <AverioButton disabled={transfers.isFetchingNextPage} onClick={() => void transfers.fetchNextPage()}>{t('goals.more')}</AverioButton>}
                {settlement.isError && <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.settlementError')}</p>}
            </div>
        </AverioDialog>}
    </div>;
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
        <h2 className="flex items-center gap-1 text-lg font-bold" aria-label={t('goals.legacyTitle')}>{t('goals.legacyTitle')}<InfoPopover label={t('goals.legacyTitle')}>{t('goals.legacyHelp')}</InfoPopover></h2>
        <div className="grid gap-4 md:grid-cols-2">{existing.map(({ goal, currency }) => <LegacyAccountTarget key={goal.accountId} goal={goal} currency={currency} userId={userId} householdId={householdId} />)}</div>
    </section>;
}

export function GoalsPage({ userId, householdId, selectedGoalId, tab, onSelectGoal, onSelectTab }: Props & {
    selectedGoalId?: string; tab: GoalTab; onSelectGoal: (id?: string) => void; onSelectTab: (tab: GoalTab) => void;
}) {
    const { t } = useTranslation();
    const [creating, setCreating] = useState(false);
    const [action, setAction] = useState<{ goalId: string; kind: 'allocate' | 'edit' | 'delete' } | null>(null);
    const today = format(new Date(), 'yyyy-MM-dd');
    const query = useQuery(goalApi.list(userId, householdId, today));
    const selected = query.data?.find(goal => goal.id === selectedGoalId);
    const actionGoal = query.data?.find(goal => goal.id === action?.goalId);
    const closeAction = () => setAction(null);
    return <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="flex items-center gap-1 text-2xl font-bold" aria-label={t('goals.title')}>{t('goals.title')}<InfoPopover label={t('goals.title')}>{t('goals.subtitle')}</InfoPopover></h1>
            {!selectedGoalId && <AverioButton variant="primary" onClick={() => setCreating(true)}><ConceptIcon name="plus" />{t('goals.new')}</AverioButton>}
        </header>
        {query.isPending ? <p role="status">{t('common.status.loading')}</p> : query.isError
            ? <AverioCard><p role="alert">{t('goals.loadError')}</p><AverioButton onClick={() => void query.refetch()}>{t('goals.retry')}</AverioButton></AverioCard>
            : selected ? <GoalDetail key={selected.id} goal={selected} allGoals={query.data} today={today} userId={userId} householdId={householdId}
                tab={tab} onTab={onSelectTab} onBack={() => onSelectGoal()} onAllocate={() => setAction({ goalId: selected.id, kind: 'allocate' })}
                onEdit={() => setAction({ goalId: selected.id, kind: 'edit' })} onDelete={() => setAction({ goalId: selected.id, kind: 'delete' })} />
                : selectedGoalId ? <AverioCard className="space-y-3"><p role="status">{t('goals.notFound')}</p><AverioButton onClick={() => onSelectGoal()}>{t('goals.back')}</AverioButton></AverioCard>
                    : query.data.length ? <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-3">{query.data.map(goal => <GoalSummary key={goal.id} goal={goal} today={today}
                        onDetails={() => onSelectGoal(goal.id)} onAllocate={() => setAction({ goalId: goal.id, kind: 'allocate' })}
                        onEdit={() => setAction({ goalId: goal.id, kind: 'edit' })} onDelete={() => setAction({ goalId: goal.id, kind: 'delete' })} />)}</div>
                        : <AverioCard className="grid justify-items-center gap-3 py-10 text-center"><ConceptIcon name="goals" /><h2 className="font-bold">{t('goals.emptyTitle')}</h2><p>{t('goals.empty')}</p><AverioButton variant="primary" onClick={() => setCreating(true)}>{t('goals.new')}</AverioButton></AverioCard>}
        {!selectedGoalId && <LegacyAccountTargets userId={userId} householdId={householdId} today={today} />}
        {creating && <GoalForm householdId={householdId} onDone={() => setCreating(false)} />}
        {actionGoal && action?.kind === 'allocate' && <GoalFundingDialog goal={actionGoal} userId={userId} householdId={householdId} onDone={closeAction} />}
        {actionGoal && action?.kind === 'edit' && <GoalForm householdId={householdId} goal={actionGoal} onDone={closeAction} />}
        {actionGoal && action?.kind === 'delete' && <GoalDeleteDialog householdId={householdId} goal={actionGoal} onDone={closeAction}
            onDeleted={() => { closeAction(); if (selectedGoalId === actionGoal.id) onSelectGoal(); }} />}
    </main>;
}
