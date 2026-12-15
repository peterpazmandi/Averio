import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AverioDialog } from '../../shared/components/ui/AverioDialog';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioField, AverioInput, AverioSelect } from '../../shared/components/ui/AverioFormControls';
import { normalizeBalanceInput } from '../../shared/money/decimalAmount';
import { accountsQueries } from '../accounts/api/accountsQueries';
import { goalApi, type Goal } from './goalQueries';
import { formatGoalAmount } from './goalPresentation';

export function GoalFundingDialog({ goal, userId, householdId, onDone }: {
    goal: Goal; userId: string; householdId: string; onDone: () => void;
}) {
    const { t, i18n } = useTranslation();
    const formId = useId();
    const balanceId = useId();
    const cache = useQueryClient();
    const [accountId, setAccountId] = useState('');
    const [amount, setAmount] = useState('');
    const accounts = useQuery(accountsQueries.list(userId, householdId));
    const availability = useQuery(goalApi.accounts(userId, householdId));
    const eligible = (accounts.data ?? []).filter(account => account.status === 'Active'
        && account.currency === goal.currency && availability.data?.some(item => item.accountId === account.id)
        && (goal.ownerHouseholdMemberId ? account.visibility === 'Private'
            && account.owners.some(owner => owner.householdMemberId === goal.ownerHouseholdMemberId)
            : account.visibility === 'Household'));
    const balance = availability.data?.find(item => item.accountId === accountId)?.available;
    const normalized = normalizeBalanceInput(amount);
    const save = useMutation({
        mutationFn: () => goalApi.allocate(householdId, goal.id, accountId, normalized!),
        onSuccess: async () => { await cache.invalidateQueries({ queryKey: ['goals'] }); onDone(); },
    });
    const failed = accounts.isError || availability.isError;
    return <AverioDialog open animated title={t('goals.allocateFor', { name: goal.name })}
        closeLabel={t('goals.cancel')} onDismiss={onDone} busy={save.isPending}
        actions={<><AverioButton disabled={save.isPending} onClick={onDone}>{t('goals.cancel')}</AverioButton>
            <AverioButton type="submit" form={formId} variant="primary"
                disabled={save.isPending || !accountId || !normalized || Number(normalized) <= 0 || failed}>
                {t('goals.allocate')}
            </AverioButton></>}>
        <form id={formId} className="space-y-4" onSubmit={event => {
            event.preventDefault();
            if (accountId && normalized && Number(normalized) > 0 && !save.isPending && !failed) save.mutate();
        }}>
            {accounts.isPending || availability.isPending ? <p role="status">{t('common.status.loading')}</p> : failed
                ? <div role="alert"><p>{t('goals.loadError')}</p><AverioButton onClick={() => { void accounts.refetch(); void availability.refetch(); }}>{t('goals.retry')}</AverioButton></div>
                : <>
                    <AverioField>{t('goals.account')}<AverioSelect required value={accountId} aria-describedby={balanceId}
                        onChange={event => setAccountId(event.target.value)}>
                        <option value="">{t('goals.chooseAccount')}</option>
                        {eligible.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                    </AverioSelect></AverioField>
                    <p id={balanceId} className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                        {balance !== undefined ? t('goals.unallocated', { amount: formatGoalAmount(balance, goal.currency, i18n.language) })
                            : eligible.length ? '' : t('goals.noAccounts')}
                    </p>
                    <AverioField>{t('goals.amount')} · {goal.currency}<AverioInput required inputMode="decimal" value={amount}
                        onChange={event => setAmount(event.target.value)} /></AverioField>
                </>}
            {save.isError && <p role="alert" className="text-red-600 dark:text-red-400">{t('goals.allocationError')}</p>}
        </form>
    </AverioDialog>;
}
