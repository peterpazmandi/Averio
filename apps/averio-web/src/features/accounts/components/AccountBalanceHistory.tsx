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

export function AccountBalanceHistory({ account, options, userId, householdId, canEdit }: {
    account: AccountResponse; options: AccountOwnerOptionsResponse;
    userId: string; householdId: string; canEdit: boolean;
}) {
    const { t, i18n } = useTranslation();
    const client = useQueryClient();
    const [target, setTarget] = useState(account.currentBalanceAmount);
    const [error, setError] = useState<string | null>(null);
    const history = useQuery(accountsQueries.history(userId, householdId, account.id));
    const change = useMutation({
        mutationFn: (balance: string) => setAccountBalance(householdId, account.id, balance, account.updatedAt),
        onSuccess: async () => {
            setError(null);
            await client.invalidateQueries({ queryKey: accountsQueryKeys.household(userId, householdId) });
            await client.invalidateQueries({ queryKey: ['statistics', userId, householdId] });
            await client.invalidateQueries({ queryKey: dashboardQueryKeys.household(userId, householdId) });
            await client.invalidateQueries({ queryKey: goalKeys.household(userId, householdId) });
        },
        onError: async (cause) => {
            setError(cause instanceof ApiError ? cause.message : t('errors.genericDescription'));
            if (cause instanceof ApiError && cause.status === 409)
                await client.invalidateQueries({ queryKey: accountsQueryKeys.household(userId, householdId) });
        },
    });
    const language = i18n.resolvedLanguage ?? i18n.language;
    const money = (amount: string) => formatDecimalAmount(amount, account.currency, language);
    const names = new Map(options.members.map(member => [member.householdMemberId, member.displayName ?? t('accountManagement.historyUnknown')]));
    const value = (field: string | null, raw: string | null) => {
        if (raw === null) return t('accountManagement.historyNone');
        if (field === 'Holders') return raw.split(', ').map(id => names.get(id) ?? t('accountManagement.historyFormer')).join(', ');
        if (field === 'Reporting') return t(raw === 'True' ? 'accountManagement.historyYes' : 'accountManagement.historyNo');
        if (field === 'BalanceAnchorAmount') return money(raw);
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
                const normalized = normalizeBalanceInput(target);
                if (!normalized) { setError(t('onboarding.account.invalidBalance')); return; }
                if (normalized === account.currentBalanceAmount) return;
                void change.mutateAsync(normalized).catch(() => undefined);
            }}>
                <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm font-medium">
                    {t('accountManagement.newBalance')}
                    <input className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-slate-900 focus-visible:outline-2 focus-visible:outline-primary-500 dark:border-slate-600 dark:bg-slate-900 dark:text-white" inputMode="decimal" required value={target}
                        onChange={event => setTarget(event.target.value)} disabled={change.isPending} />
                </label>
                <AverioButton variant="primary" type="submit" disabled={change.isPending}>
                    {t(change.isPending ? 'common.status.loading' : 'accountManagement.saveBalance')}
                </AverioButton>
            </form>
            {error && <p role="alert" className="text-sm text-red-600 dark:text-red-300">{error}</p>}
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
