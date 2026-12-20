import { useEffect, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../shared/api/ApiError';
import { AverioBrand } from '../../shared/components/branding/AverioBrand';
import { ConceptPreferences } from '../../shared/components/concept/ConceptPreferences';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioDialog } from '../../shared/components/ui/AverioDialog';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { billingActions, billingKeys, hostedBillingUrl } from './billingApi';
import { useBillingSession } from './useBillingSession';
import { ProfileNavigation } from '../profile/ProfileNavigation';

export function PurchasesPage({ userId, onboardingRequired, returned, embedded = false }: { userId: string; onboardingRequired: boolean; returned: boolean; embedded?: boolean }) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const isCurrentSession = useBillingSession();
    const [target, setTarget] = useState<{ id: string; label: string }>();
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [pollExpired, setPollExpired] = useState(false);
    const [watchEpoch, setWatchEpoch] = useState(0);
    useEffect(() => {
        const timer = window.setTimeout(() => setPollExpired(true), 120_000);
        return () => window.clearTimeout(timer);
    }, [watchEpoch]);
    const restartWatch = () => { setPollExpired(false); setWatchEpoch(value => value + 1); };
    const purchases = useInfiniteQuery({
        queryKey: billingKeys.purchases(userId), initialPageParam: 0,
        queryFn: ({ pageParam, signal }) => billingActions.purchases(pageParam, signal),
        getNextPageParam: (last, pages) => last.length === 100 && pages.length * 100 <= 10_000 ? pages.length * 100 : undefined,
        staleTime: 0, retry: false,
        refetchInterval: query => !pollExpired && !query.state.error && (returned
            || query.state.data?.pages.some(page => page.some(row => row.cancellationRequested && !row.cancellationConfirmed))) ? 5_000 : false,
    });
    const manualRefresh = useMutation({ mutationFn: async () => { restartWatch(); await purchases.refetch(); } });
    const action = useMutation({
        retry: false, gcTime: 0,
        mutationFn: async ({ kind, id }: { kind: 'portal' | 'cancel'; id: string }) => {
            if (kind === 'cancel') return billingActions.cancelPurchase(id);
            const result = await billingActions.portal(id);
            if (!isCurrentSession()) return;
            window.location.assign(hostedBillingUrl(result.url, 'portal'));
        },
        onMutate: () => { setError(''); setNotice(''); },
        onSuccess: async (_, intent) => {
            if (!isCurrentSession()) return;
            setTarget(undefined);
            restartWatch();
            if (intent.kind === 'cancel') setNotice(t('billing.cancelled'));
            await cache.invalidateQueries({ queryKey: billingKeys.all(userId) });
        },
        onError: failure => {
            if (!isCurrentSession()) return;
            setTarget(undefined);
            setError(t(failure instanceof ApiError && failure.code === 'billing_changed' ? 'billing.changed' : 'billing.error'));
        },
    });
    const locale = i18n.resolvedLanguage ?? i18n.language;
    const date = (value: string | null) => value ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : t('billing.dateUnknown');
    const rows = purchases.data?.pages.flat() ?? [];
    const busy = action.isPending || manualRefresh.isPending;
    const Heading = embedded ? 'h2' : 'h1';
    return <div className={embedded ? 'mx-auto max-w-6xl space-y-5 text-[#152033] dark:text-[#F3F6FA]' : 'min-h-dvh bg-[#F5F7FA] px-4 py-6 text-[#152033] dark:bg-[#07111F] dark:text-[#F3F6FA] sm:px-6'}>
        <div className={embedded ? 'space-y-5' : 'mx-auto max-w-4xl space-y-5'}>
            {!embedded && <header className="flex flex-wrap items-center justify-between gap-3"><AverioBrand /><ConceptPreferences /></header>}
            <header className="flex flex-wrap items-center justify-between gap-3">
                <Heading className="text-2xl font-bold" aria-label={t('billing.purchases')}>{t('billing.purchases')} <InfoPopover label={t('billing.purchases')}>{t('billing.purchasesHelp')}</InfoPopover></Heading>
                <AverioButton disabled={purchases.isPending || busy} onClick={() => manualRefresh.mutate()}>{t('billing.refresh')}</AverioButton></header>
            <div className={embedded ? 'grid items-start gap-5 lg:grid-cols-[240px_minmax(0,1fr)]' : ''}>
            {embedded && <AverioCard className="p-3 lg:sticky lg:top-24"><ProfileNavigation active="purchases" /></AverioCard>}
            <div className="min-w-0 space-y-5">
            {returned && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm dark:bg-emerald-950">{t('billing.returned')}</p>}
            {purchases.isPending && <p role="status">{t('billing.loading')}</p>}
            {purchases.isError && <AverioCard className="space-y-3 p-5"><p role="alert">{t('billing.loadError')}</p><AverioButton disabled={busy} onClick={() => manualRefresh.mutate()}>{t('billing.retry')}</AverioButton></AverioCard>}
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
            {notice && <p role="status" className="text-sm text-emerald-800 dark:text-emerald-200">{notice}</p>}
            {purchases.isSuccess && rows.length === 0 && <AverioCard className="space-y-3 p-8 text-center">
                <svg aria-hidden="true" focusable="false" viewBox="0 0 120 90" className="mx-auto h-24 w-32 text-emerald-500"><rect x="20" y="12" width="80" height="65" rx="13" fill="currentColor" opacity=".1" /><path d="M38 52h44M38 62h26M40 25l10 9 10-17 10 17 10-9-5 20H45Z" fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" /></svg>
                <h2 className="text-xl font-bold">{t('billing.noPurchases')}</h2><p className="mx-auto max-w-md text-sm">{t('billing.noPurchasesHelp')}</p>
                <Link to={onboardingRequired ? '/onboarding' : '/app/premium'} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white focus-visible:outline-2">{t(onboardingRequired ? 'billing.backApp' : 'billing.viewPlan')}</Link>
            </AverioCard>}
            {!embedded && rows.length > 0 && <Link to={onboardingRequired ? '/onboarding' : '/app/premium'} className="inline-flex min-h-11 items-center rounded-xl px-2 text-sm font-semibold text-emerald-700 underline dark:text-emerald-300">{t('billing.backApp')}</Link>}
            {rows.map(row => <AverioCard key={row.id} className="space-y-4 p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3"><h2 className="break-words text-lg font-bold">{row.householdLabel}</h2><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold dark:bg-slate-800">{t(row.isCurrent ? 'billing.current' : 'billing.history')}</span></div>
                {row.environment === 'sandbox' && <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">{t('billing.sandbox')}</p>}
                <p className="font-semibold">{t('billing.status.' + row.status, { defaultValue: t('billing.statusUnknown') })}</p>
                <dl className="grid gap-4 text-sm sm:grid-cols-2"><div><dt className="text-slate-600 dark:text-slate-300">{t('billing.paidThrough')}</dt><dd className="mt-1 font-semibold">{date(row.paidThrough)}</dd></div><div><dt className="text-slate-600 dark:text-slate-300">{t('billing.until')}</dt><dd className="mt-1 font-semibold">{date(row.accessUntil)}</dd></div></dl>
                {row.cancellationRequested && <p role="status" className="text-sm">{t(row.cancellationConfirmed ? 'billing.cancelConfirmed' : 'billing.cancelPending')}</p>}
                {row.status === 'PastDue' && <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">{t(row.accessUntil && new Date(row.accessUntil).getTime() > purchases.dataUpdatedAt ? 'billing.graceDeadline' : 'billing.graceEnded', { date: date(row.accessUntil) })}</p>}
                <div className="flex flex-wrap gap-2">{row.canOpenPortal && <AverioButton variant={row.status === 'PastDue' ? 'primary' : 'secondary'} disabled={busy || purchases.isError} onClick={() => action.mutate({ kind: 'portal', id: row.id })}><ConceptIcon name="accounts" />{t(row.status === 'PastDue' ? 'billing.updatePayment' : 'billing.portal')}</AverioButton>}
                    {row.canRequestCancellation && <AverioButton disabled={busy || purchases.isError} onClick={() => setTarget({ id: row.id, label: row.householdLabel })}>{t('billing.cancel')}</AverioButton>}</div>
            </AverioCard>)}
            {purchases.hasNextPage && <AverioButton disabled={purchases.isFetching || busy} onClick={() => void purchases.fetchNextPage()}>{t('billing.more')}</AverioButton>}
            {target && <AverioDialog open animated title={t('billing.cancelConfirm')} closeLabel={t('billing.close')} busy={busy} onDismiss={() => setTarget(undefined)}
                actions={<><AverioButton disabled={busy} onClick={() => setTarget(undefined)}>{t('billing.close')}</AverioButton><AverioButton variant="danger" disabled={busy} onClick={() => action.mutate({ kind: 'cancel', id: target.id })}>{t(busy ? 'billing.busy' : 'billing.confirm')}</AverioButton></>}>
                <p className="mb-3 break-words font-semibold">{target.label}</p><p>{t('billing.cancelConsent')}</p>
            </AverioDialog>}
            </div>
            </div>
        </div>
    </div>;
}
