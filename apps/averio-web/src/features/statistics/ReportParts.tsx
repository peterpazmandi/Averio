import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioField, AverioInput, AverioSelect } from '../../shared/components/ui/AverioFormControls';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { formatDecimalAmount, normalizeBalanceInput } from '../../shared/money/decimalAmount';
import type { StatisticsGoal } from '../../shared/api/generated';
import { reports, reportsApi, type ReportScope } from './reportQueries';

export function ReportHeading({ title, help }: { title: string; help?: string }) {
    return (
        <h3 aria-label={title} className="flex items-center gap-1 text-lg font-bold tracking-tight">
            {title}
            {help && <InfoPopover label={title}>{help}</InfoPopover>}
        </h3>
    );
}
export function ReportStatus({ error, retry }: { error?: boolean; retry?: () => void }) {
    const { t } = useTranslation();
    return error ? (
        <div role="alert" className="flex items-center gap-3">
            <span>{t('errors.genericDescription')}</span>
            {retry && <AverioButton onClick={retry}>{t('moneyBack.retry')}</AverioButton>}
        </div>
    ) : (
        <p role="status">{t('common.status.loading')}</p>
    );
}
export function CategoryEntries({ scope, from, to, id }: { scope: ReportScope; from: string; to: string; id: string }) {
    const { t, i18n } = useTranslation();
    const [offset, setOffset] = useState(0);
    const q = useQuery(reports.entries(scope, from, to, id, offset));
    if (!q.isSuccess) return <ReportStatus error={q.isError} retry={() => void q.refetch()} />;
    return (
        <div className="grid gap-3">
            <p>
                {from} – {to} · {scope.currency}
            </p>
            {!q.data.length && <p>{t('stats.noItems')}</p>}
            {q.data.slice(0, 50).map((row, i) => (
                <div
                    key={row.transactionId + ':' + i}
                    className="grid grid-cols-[1fr_auto] items-center gap-2 border-b border-slate-200 py-2 dark:border-slate-700"
                >
                    <div className="min-w-0">
                        <Link
                            className="font-semibold text-primary-700 underline dark:text-primary-300"
                            to="/app/transactions"
                            search={{ transaction: row.transactionId }}
                        >
                            {row.transaction}
                        </Link>
                        <p className="text-sm">
                            {row.item} · {row.day}
                        </p>
                    </div>
                    <b>{formatDecimalAmount(row.amount, scope.currency, i18n.language)}</b>
                </div>
            ))}
            {(offset > 0 || q.data.length > 50) && (
                <div className="flex justify-between">
                    <AverioButton disabled={!offset} onClick={() => setOffset(offset - 50)}>
                        {t('moneyBack.previous')}
                    </AverioButton>
                    <AverioButton disabled={q.data.length <= 50} onClick={() => setOffset(offset + 50)}>
                        {t('moneyBack.next')}
                    </AverioButton>
                </div>
            )}
        </div>
    );
}
export function GoalEditor({ scope, goals, done }: { scope: ReportScope; goals: StatisticsGoal[]; done: () => void }) {
    const { t } = useTranslation();
    const available = goals.filter((g) => g.canEdit);
    const [id, setId] = useState(available[0]?.accountId ?? '');
    const goal = available.find((g) => g.accountId === id);
    const [target, setTarget] = useState(goal?.target ?? '');
    const value = normalizeBalanceInput(target);
    const cache = useQueryClient();
    const mutation = useMutation({
        mutationFn: async (value: string | null) => {
            if (!goal) throw Error();
            await reportsApi.apiV1HouseholdsHouseholdIdStatisticsGoalsAccountIdPut({
                householdId: scope.householdId,
                accountId: goal.accountId,
                savingsTargetRequest: { target: value, version: goal.version },
            });
        },
        onSuccess: async () => {
            await cache.invalidateQueries({ queryKey: ['statistics', scope.userId, scope.householdId] });
            done();
        },
    });
    if (!goal)
        return (
            <div>
                <p>{t('stats.noSavings')}</p>
                <Link className="font-semibold underline" to="/app/accounts">
                    {t('accountManagement.title')}
                </Link>
            </div>
        );
    return (
        <form
            className="grid gap-3"
            onSubmit={(e) => {
                e.preventDefault();
                if (value && Number(value) > 0) mutation.mutate(value);
            }}
        >
            <AverioField>
                {t('stats.account')}
                <AverioSelect
                    value={id}
                    onChange={(e) => {
                        setId(e.target.value);
                        setTarget(available.find((g) => g.accountId === e.target.value)?.target ?? '');
                    }}
                >
                    {available.map((g) => (
                        <option key={g.accountId} value={g.accountId}>
                            {g.name}
                        </option>
                    ))}
                </AverioSelect>
            </AverioField>
            <AverioField>
                {t('stats.target')} · {scope.currency}
                <AverioInput inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
            </AverioField>
            {mutation.isError && <p role="alert">{t('errors.genericDescription')}</p>}
            <div className="flex flex-wrap gap-2">
                <AverioButton
                    type="submit"
                    variant="primary"
                    disabled={!value || Number(value) <= 0 || mutation.isPending}
                >
                    {t('stats.save')}
                </AverioButton>
                {goal.target && (
                    <AverioButton disabled={mutation.isPending} onClick={() => mutation.mutate(null)}>
                        {t('stats.unlink')}
                    </AverioButton>
                )}
            </div>
        </form>
    );
}
