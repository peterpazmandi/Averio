import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { AccountResponse, AccountOwnerOptionsResponse } from '../../../shared/api/generated';
import { AverioCard } from '../../../shared/components/ui/AverioCard';
import { AverioButton } from '../../../shared/components/ui/AverioButton';
import { InfoPopover } from '../../../shared/components/ui/InfoPopover';
import { ApiError } from '../../../shared/api/ApiError';
import { normalizeBalanceInput, formatDecimalAmount } from '../../../shared/money/decimalAmount';
import { accountsQueries } from '../api/accountsQueries';
import { accountsQueryKeys } from '../api/accountsQueryKeys';
import { dashboardQueryKeys } from '../../dashboard/api/dashboardQueryKeys';
import { goalKeys } from '../../goals/goalQueries';
import { setAccountBalance } from '../api/accountsApi';

export function AccountBalanceHistory({ account, options, userId, householdId, canEdit, onBalanceSaved }: {
    account: AccountResponse; options: AccountOwnerOptionsResponse;
    userId: string; householdId: string; canEdit: boolean;
    onBalanceSaved?: (baseVersion: string, committedVersion: string) => void;
}) {
    const { t, i18n } = useTranslation();
    const client = useQueryClient();
    const [target, setTarget] = useState(account.currentBalanceAmount);
    const [reviewedBalance, setReviewedBalance] = useState(account.currentBalanceAmount);
    const [reviewedVersion, setReviewedVersion] = useState(account.updatedAt);
    const [dirty, setDirty] = useState(false);
    const [conflict, setConflict] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const history = useQuery(accountsQueries.history(userId, householdId, account.id));
    // A pristine input follows account refreshes; a draft retains its reviewed version.
    const displayedTarget = dirty ? target : account.currentBalanceAmount;
    const submittedBalance = dirty ? reviewedBalance : account.currentBalanceAmount;
    const submittedVersion = dirty ? reviewedVersion : account.updatedAt;
    const change = useMutation({
        mutationFn: ({ balance, baseBalance, baseVersion }: { balance: string; baseBalance: string; baseVersion: string }) =>
            setAccountBalance(householdId, account.id, balance, baseBalance, baseVersion),
        onSuccess: (result, variables) => {
            setError(null);
            setConflict(false);
            onBalanceSaved?.(variables.baseVersion, result.updatedAt);
            // The PUT has committed. Reflect its exact result before refreshing; a failed GET
            // must never turn a successful correction into a failed mutation or stale draft.
            client.setQueryData(accountsQueryKeys.detail(userId, householdId, account.id),
                (previous: AccountResponse | undefined) => previous && ({
                    ...previous, currentBalanceAmount: variables.balance, updatedAt: result.updatedAt,
                }));
            setReviewedBalance(variables.balance);
            setReviewedVersion(result.updatedAt);
            setTarget(variables.balance);
            setDirty(false);
            void Promise.allSettled([
                client.invalidateQueries({ queryKey: accountsQueryKeys.household(userId, householdId) }),
                client.invalidateQueries({ queryKey: ['statistics', userId, householdId] }),
                client.invalidateQueries({ queryKey: dashboardQueryKeys.household(userId, householdId) }),
                client.invalidateQueries({ queryKey: goalKeys.household(userId, householdId) }),
            ]);
        },
        onError: async (cause) => {
            setError(cause instanceof ApiError ? cause.message : t('errors.genericDescription'));
            if (cause instanceof ApiError && cause.status === 409) {
                setConflict(true);
                await client.invalidateQueries({ queryKey: accountsQueryKeys.household(userId, householdId) });
            }
        },
    });
    const language = i18n.resolvedLanguage ?? i18n.language;
    const money = (amount: string) => formatDecimalAmount(amount, account.currency, language);
    const names = new Map(options.members.map(member => [member.householdMemberId, member.displayName ?? t('accountManagement.historyUnknown')]));
    const value = (field: string | null, raw: string | null) => {
        if (raw === null) return t('accountManagement.historyNone');
        if (field === 'Holders') return raw ? raw.split(', ').map(id => names.get(id) ?? t('accountManagement.historyFormer')).join(', ') : t('accountManagement.historyNone');
        if (field === 'Reporting') return t(raw === 'True' ? 'accountManagement.historyYes' : 'accountManagement.historyNo');
        if (field === 'BalanceAnchorAmount') return money(raw);
        if (field === 'SavingsTarget') return money(raw);
        if (field === 'SavingsTargetDate') return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(raw + 'T00:00:00Z'));
        if (field === 'Type') {
            const type = ({ Checking: 'checking', Savings: 'savings', Cash: 'cash', CreditCard: 'creditCard' } as Record<string, string>)[raw];
            return type ? t(`onboarding.account.${type}`) : raw;
        }
        if (field === 'Visibility') return t(raw === 'Private' ? 'accountManagement.historyPrivate' : 'accountManagement.historyShared');
        return raw;
    };

    return <div className="mt-5 space-y-4">
        {canEdit && <AverioCard className="space-y-4">
            <h3 className="font-semibold">{t('accountManagement.setBalance')}{' '}
                <InfoPopover label={t('accountManagement.setBalance')}>{t('accountManagement.setBalanceHelp')}</InfoPopover></h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">{t('accountManagement.trackedNow', { amount: money(account.currentBalanceAmount) })}</p>
            <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
                event.preventDefault();
                const normalized = normalizeBalanceInput(displayedTarget);
                if (!normalized) { setError(t('onboarding.account.invalidBalance')); return; }
                void change.mutateAsync({ balance: normalized, baseBalance: submittedBalance, baseVersion: submittedVersion })
                    .catch(() => undefined);
            }}>
                <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm font-medium">
                    {t('accountManagement.newBalance')}
                    <input className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-slate-900 focus-visible:outline-2 focus-visible:outline-primary-500 dark:border-slate-600 dark:bg-slate-900 dark:text-white" inputMode="decimal" required value={displayedTarget}
                        onChange={event => {
                            if (!dirty) {
                                setReviewedBalance(account.currentBalanceAmount);
                                setReviewedVersion(account.updatedAt);
                            }
                            setTarget(event.target.value);
                            setDirty(true);
                        }} disabled={change.isPending || conflict} />
                </label>
                <AverioButton variant="primary" type="submit" disabled={change.isPending || conflict}>
                    {t(change.isPending ? 'common.status.loading' : 'accountManagement.saveBalance')}
                </AverioButton>
            </form>
            {error && <p role="alert" className="text-sm text-red-600 dark:text-red-300">{error}</p>}
            {conflict && <AverioButton disabled={change.isPending} onClick={() => {
                // Accept exactly the amount displayed on this button. If it changed after
                // rendering, the server's balance precondition will reject the retry.
                setReviewedBalance(account.currentBalanceAmount);
                setReviewedVersion(account.updatedAt);
                setConflict(false);
                setError(null);
            }}>{t('accountManagement.reviewLatestBalance', { amount: money(account.currentBalanceAmount) })}</AverioButton>}
        </AverioCard>}
        <AverioCard className="space-y-3">
            <h3 className="font-semibold">{t('accountManagement.changeHistory')}</h3>
            {history.isPending ? <p role="status">{t('common.status.loading')}</p> : history.isError
                ? <div role="alert" className="space-x-2"><span>{t('errors.genericDescription')}</span>
                    <AverioButton onClick={() => void history.refetch()}>{t('common.actions.retry')}</AverioButton></div>
                : !history.data?.length ? <p className="text-sm text-slate-600 dark:text-slate-300">{t('accountManagement.historyEmpty')}</p>
                    : <ol className="divide-y divide-slate-200 dark:divide-slate-700">{history.data.map(entry => {
                        const field = entry.field ? t(`accountManagement.historyField.${entry.field}`) : '';
                        return <li key={entry.id} className="py-3 text-sm">
                            <p className="font-medium">{t(`accountManagement.historyKind.${entry.kind}`, { field })}</p>
                            <p className="text-slate-600 dark:text-slate-300">
                                {entry.actorName ?? t('accountManagement.historyFormer')}{' · '}
                                <time dateTime={entry.createdAt}>{new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.createdAt))}</time>
                            </p>
                            {entry.kind === 'Balance'
                                ? <p>{money(entry.before ?? '0')} → {money(entry.after ?? '0')}{' · '}{t('accountManagement.historyEffective', { date: entry.effectiveDate })}</p>
                                : entry.kind === 'Details' ? <p>{value(entry.field, entry.before)} → {value(entry.field, entry.after)}</p>
                                    : entry.kind === 'Created' ? <p>{t('accountManagement.historyStarting', { amount: money(entry.after ?? '0'), date: entry.effectiveDate })}</p> : null}
                        </li>;
                    })}</ol>}
        </AverioCard>
    </div>;
}
