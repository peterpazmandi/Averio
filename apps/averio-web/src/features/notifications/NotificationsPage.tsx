import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { notificationsApi, notificationKeys } from './notificationsApi';
import { NotificationPreferencesPanel } from './NotificationPreferencesPanel';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';

function previousReviewMonth(createdAt: string) {
    const parts = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'numeric' }).formatToParts(new Date(createdAt));
    const part = (key: string) => Number(parts.find(p => p.type === key)?.value);
    return new Date(Date.UTC(part('year'), part('month') - 2, 1)).toISOString().slice(0, 7);
}

export function NotificationsPage({ userId, householdId, focusedNotificationId, onClearFocus }: {
    userId: string; householdId: string; focusedNotificationId?: string; onClearFocus?: () => void;
}) {
    const { t, i18n } = useTranslation();
    const client = useQueryClient();
    const [preferencesOpen, setPreferencesOpen] = useState(false);
    const [preferencesMounted, setPreferencesMounted] = useState(false);
    useEffect(() => {
        if (!preferencesMounted) return;
        let secondFrame: number | undefined;
        const firstFrame = requestAnimationFrame(() => {
            secondFrame = requestAnimationFrame(() => setPreferencesOpen(true));
        });
        return () => { cancelAnimationFrame(firstFrame); if (secondFrame !== undefined) cancelAnimationFrame(secondFrame); };
    }, [preferencesMounted]);
    useEffect(() => {
        if (!preferencesMounted || preferencesOpen) return;
        const timeout = window.setTimeout(() => setPreferencesMounted(false), 220);
        return () => window.clearTimeout(timeout);
    }, [preferencesMounted, preferencesOpen]);
    const list = useQuery({ queryKey: notificationKeys.list(userId, householdId), queryFn: () => notificationsApi.list(householdId),
        staleTime: 30_000, refetchOnWindowFocus: true });
    const refresh = () => client.invalidateQueries({ queryKey: ['notifications', userId] });
    const read = useMutation({ mutationFn: notificationsApi.read, onSuccess: refresh });
    const dismiss = useMutation({ mutationFn: notificationsApi.dismiss, onSuccess: refresh });
    const readAll = useMutation({ mutationFn: () => notificationsApi.readAll(householdId), onSuccess: refresh });
    const visibleRows = focusedNotificationId
        ? list.data?.filter(row => row.id === focusedNotificationId) ?? []
        : list.data ?? [];
    return <section className="grid gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold">{t('inbox.title')}</h2>
            <div className="flex items-center gap-2">
                <AverioButton aria-label={t('inbox.preferences.trigger')}
                    aria-controls={preferencesMounted ? 'notification-preferences' : undefined}
                    aria-expanded={preferencesOpen} className="max-sm:w-11 max-sm:px-0"
                    onClick={() => {
                        if (preferencesOpen) setPreferencesOpen(false);
                        else if (preferencesMounted) setPreferencesOpen(true);
                        else setPreferencesMounted(true);
                    }}>
                    <ConceptIcon name="settings" /><span className="hidden sm:inline">{t('inbox.preferences.trigger')}</span>
                </AverioButton>
                <AverioButton disabled={!list.data?.some(n => !n.readAt) || readAll.isPending}
                    onClick={() => readAll.mutate()}>{t('inbox.readAll')}</AverioButton>
            </div>
        </div>
        {preferencesMounted && <div id="notification-preferences" aria-hidden={!preferencesOpen} inert={!preferencesOpen}
            className={`grid min-w-0 transition-[grid-template-rows,opacity,transform] duration-200 ease-out motion-reduce:transition-none ${preferencesOpen ? 'grid-rows-[1fr] translate-y-0 opacity-100' : 'grid-rows-[0fr] -translate-y-2 opacity-0'}`}>
            <div className="min-h-0 overflow-hidden"><NotificationPreferencesPanel userId={userId} /></div>
        </div>}
        {list.isPending && <p role="status">{t('common.status.loading')}</p>}
        {list.isError && <p role="alert">{t('inbox.error')} <AverioButton onClick={() => void list.refetch()}>{t('common.actions.retry')}</AverioButton></p>}
        {(read.isError || dismiss.isError || readAll.isError) && <p role="alert">{t('inbox.error')}</p>}
        {focusedNotificationId && list.isSuccess && visibleRows.length === 0 && <AverioCard className="space-y-3 py-8 text-center">
            <p>{t('inbox.unavailable')}</p>
            <AverioButton onClick={onClearFocus}>{t('inbox.showAll')}</AverioButton>
        </AverioCard>}
        {!focusedNotificationId && list.isSuccess && list.data.length === 0 && <AverioCard className="py-10 text-center">
            <span aria-hidden="true" className="text-4xl text-emerald-500">✓</span>
            <h3 className="mt-3 text-xl font-bold">{t('inbox.empty')}</h3>
            <p className="mt-2">{t('inbox.emptyHelp')}</p>
        </AverioCard>}
        {focusedNotificationId && visibleRows.length > 0 && <AverioButton onClick={onClearFocus}>{t('inbox.showAll')}</AverioButton>}
        {visibleRows.map(row => <AverioCard key={row.id} className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
                <div className="flex items-center gap-2">
                    {!row.readAt && <span className="size-2 rounded-full bg-emerald-500" aria-label={t('inbox.unread')} />}
                    <h3 className="font-semibold">{t(`inbox.types.${row.type}`, { defaultValue: t('inbox.generic') })}</h3>
                </div>
                <time className="text-sm text-slate-500 dark:text-slate-400" dateTime={row.createdAt}>
                    {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(row.createdAt))}
                </time>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {row.type === 'PremiumActivated'
                    ? <Link to="/app/statistics" onClick={() => { if (!row.readAt) read.mutate(row.id); }} className="inline-flex min-h-11 items-center rounded-xl px-3 font-semibold text-emerald-700 focus-visible:outline-2 dark:text-emerald-300">{t('inbox.review')}</Link>
                    : row.type === 'MonthlyStatisticsReview'
                    ? <Link to="/app/statistics" search={{ month: previousReviewMonth(row.createdAt) }} onClick={() => { if (!row.readAt) read.mutate(row.id); }} className="font-semibold text-primary-700 underline dark:text-primary-300">{t('stats.review')}</Link>
                    : row.type.startsWith('Reimbursement')
                    ? <Link to="/app/money-back" search={{ claim: row.targetId }} onClick={() => { if (!row.readAt) read.mutate(row.id); }}
                        className="inline-flex min-h-11 items-center rounded-xl px-3 font-semibold text-emerald-700 focus-visible:outline-2 dark:text-emerald-300">{t('inbox.review')}</Link>
                    : row.type.startsWith('HouseholdTransaction')
                    ? <Link to="/app/transactions" search={{ transaction: row.targetId }} onClick={() => { if (!row.readAt) read.mutate(row.id); }}
                        className="inline-flex min-h-11 items-center rounded-xl px-3 font-semibold text-emerald-700 focus-visible:outline-2 dark:text-emerald-300">{t('inbox.review')}</Link>
                    : row.type.startsWith('HouseholdTransfer')
                    ? <Link to="/app/transfers" search={{ transfer: row.targetId }} onClick={() => { if (!row.readAt) read.mutate(row.id); }}
                        className="inline-flex min-h-11 items-center rounded-xl px-3 font-semibold text-emerald-700 focus-visible:outline-2 dark:text-emerald-300">{t('inbox.review')}</Link>
                    : <Link to="/app/recurring" search={{ rule: row.targetId }} onClick={() => { if (!row.readAt) read.mutate(row.id); }}
                        className="inline-flex min-h-11 items-center rounded-xl px-3 font-semibold text-emerald-700 focus-visible:outline-2 dark:text-emerald-300">{t('inbox.review')}</Link>}
                {!row.readAt && <AverioButton disabled={read.isPending} onClick={() => read.mutate(row.id)}>{t('inbox.markRead')}</AverioButton>}
                <AverioButton disabled={dismiss.isPending} onClick={() => dismiss.mutate(row.id)}>{t('inbox.dismiss')}</AverioButton>
            </div>
        </AverioCard>)}
    </section>;
}
