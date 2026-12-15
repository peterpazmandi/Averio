import { useTranslation } from 'react-i18next';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';
import { formatGoalAmount } from './goalPresentation';
import type { Goal } from './goalQueries';

export function GoalProgress({ goal }: { goal: Pick<Goal, 'name' | 'saved' | 'targetAmount'> }) {
    const { t } = useTranslation();
    const progress = Math.min(100, Math.max(0, Number(goal.saved) / Number(goal.targetAmount) * 100));
    return <div role="progressbar" aria-label={t('goals.namedProgress', { name: goal.name })}
        aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}
        className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700">
        <div className="h-full rounded-full bg-primary-500 transition-[width] motion-reduce:transition-none" style={{ width: `${progress}%` }} />
    </div>;
}

export function GoalSummary({ goal, today, onDetails, onAllocate, onEdit, onDelete }: {
    goal: Goal; today: string; onDetails?: () => void; onAllocate: () => void;
    onEdit?: () => void; onDelete?: () => void;
}) {
    const { t, i18n } = useTranslation();
    const complete = Number(goal.remaining) <= 0;
    const overdue = Boolean(goal.targetDate && goal.targetDate < today && !complete);
    const behind = !complete && goal.onTrack === false;
    const progress = Math.min(100, Number(goal.saved) / Number(goal.targetAmount) * 100);
    const money = (value: string) => formatGoalAmount(value, goal.currency, i18n.language);
    return <AverioCard className="space-y-4" aria-label={goal.name}>
        <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300"><ConceptIcon name="goals" /></span>
            <div className="min-w-0 flex-1">
                <h2 className="break-words text-base font-bold">{goal.name}</h2>
                <span className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                    <ConceptIcon name={goal.ownerHouseholdMemberId ? 'lock' : 'household'} />
                    {t(goal.ownerHouseholdMemberId ? 'goals.private' : 'goals.household')}
                </span>
            </div>
            {onEdit && onDelete && <details className="relative shrink-0">
                <summary aria-label={t('goals.actions', { name: goal.name })} className="grid size-11 cursor-pointer list-none place-items-center rounded-xl hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-primary-500 dark:hover:bg-slate-800 [&::-webkit-details-marker]:hidden"><ConceptIcon name="more" /></summary>
                <div className="absolute right-0 z-10 grid min-w-40 gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                    <AverioButton onClick={event => { const menu = event.currentTarget.closest('details'); menu?.removeAttribute('open'); menu?.querySelector('summary')?.focus(); onEdit(); }}>{t('goals.edit')}</AverioButton>
                    <AverioButton variant="danger" onClick={event => { const menu = event.currentTarget.closest('details'); menu?.removeAttribute('open'); menu?.querySelector('summary')?.focus(); onDelete(); }}>{t('goals.delete')}</AverioButton>
                </div>
            </details>}
        </div>
        <div className="space-y-2">
            <p className="break-words text-2xl font-bold tracking-tight tabular-nums">{money(goal.saved)}</p>
            <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-500 dark:text-slate-400">
                <span>{t('goals.ofTarget', { amount: money(goal.targetAmount) })}</span>
                <span className="font-semibold tabular-nums">{new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 }).format(progress / 100)}</span>
            </div>
            <GoalProgress goal={goal} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
            <span>{goal.targetDate ? t('goals.due', { date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(goal.targetDate + 'T00:00:00Z')) }) : t('goals.noDeadline')}</span>
            {complete && <span className="font-semibold text-primary-700 dark:text-primary-300">{t('goals.completed')}</span>}
            {!complete && goal.onTrack === true && <span className="font-semibold text-primary-700 dark:text-primary-300">{t('goals.onTrack')}</span>}
            {(behind || overdue) && <span className="inline-flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-300">
                {t(overdue ? 'goals.overdue' : 'goals.behind')}
                <InfoPopover label={t('goals.planning')}>
                    {goal.monthlyRequired ? t('goals.monthly', { amount: money(goal.monthlyRequired) }) : t('goals.planHelp')}
                </InfoPopover>
            </span>}
        </div>
        {goal.underfunded && <p role="status" className="text-sm font-semibold text-amber-800 dark:text-amber-300">{t('goals.reviewFunding')}</p>}
        <div className="flex flex-wrap gap-2">
            <AverioButton variant="primary" onClick={onAllocate}>{t('goals.allocate')}</AverioButton>
            {onDetails && <AverioButton onClick={onDetails}>{t('goals.details')}</AverioButton>}
        </div>
    </AverioCard>;
}
