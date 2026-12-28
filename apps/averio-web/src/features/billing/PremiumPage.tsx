import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../shared/api/ApiError';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioDialog } from '../../shared/components/ui/AverioDialog';
import { AverioField, AverioSelect } from '../../shared/components/ui/AverioFormControls';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';
import { householdQueries } from '../household/householdQueries';
import { useBillingSession } from './useBillingSession';
import { billingActions, billingKeys, billingQueries, hostedBillingUrl, rememberCheckout, startSelfCheckout, type billingSearch } from './billingApi';

type Choice = { kind: 'nominate'; id: string; version: string; name: string }
    | { kind: 'accept'; version: string }
    | { kind: 'selfCheckout'; id: string; version: string }
    | { kind: 'checkout' }
    | { kind: 'cancel' | 'cancelCheckout'; id: string };
type Action = Choice | { kind: 'beta'; withdrawId?: string } | { kind: 'interest'; response: 'premium_interest' | 'premium_interest_declined' | 'premium_interest_withdrawn' } | { kind: 'portal'; id: string };
const buttonLink = 'inline-flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-emerald-700 underline focus-visible:outline-2 focus-visible:outline-emerald-500 dark:text-emerald-300';

export function PremiumPage({ userId, householdId, search }: { userId: string; householdId: string; search: ReturnType<typeof billingSearch> }) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const isCurrentSession = useBillingSession();
    const viewed = useRef(false);
    const [preview, setPreview] = useState(false);
    useEffect(() => {
        if (viewed.current) return;
        viewed.current = true;
        void billingActions.engagement(householdId, 'upgrade_viewed').catch(() => undefined);
    }, [householdId]);
    const [choice, setChoice] = useState<Choice>();
    const [memberId, setMemberId] = useState('');
    const [localCheckoutId, setLocalCheckoutId] = useState<string>();
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [pollExpired, setPollExpired] = useState(false);
    const [watchEpoch, setWatchEpoch] = useState(0);
    const paidState = useRef<string | undefined>(undefined);
    useEffect(() => {
        const timer = window.setTimeout(() => setPollExpired(true), 120_000);
        return () => window.clearTimeout(timer);
    }, [watchEpoch]);
    const summary = useQuery({
        ...billingQueries.household(userId, householdId),
        refetchInterval: query => {
            if (pollExpired || query.state.error) return false;
            const v = query.state.data;
            return v && (v.currentCheckoutId || v.nomineeDisplayName || v.status === 'Pending' || v.cancellationRequested && !v.cancellationConfirmed
                || search.billing === 'success' && v.status === 'Free') ? 5_000 : false;
        },
    });
    const household = useQuery(householdQueries.detail(userId, householdId));
    const checkoutId = summary.data?.currentCheckoutId ?? localCheckoutId ?? search.checkout ?? '';
    const checkout = useQuery({
        ...billingQueries.checkout(userId, checkoutId), enabled: !!checkoutId && !!summary.data?.checkoutEnabled,
        refetchInterval: query => !pollExpired && !query.state.error && query.state.data
            && ['Pending', 'Open'].includes(query.state.data.status) ? 5_000 : false,
    });
    useEffect(() => {
        if (!summary.data) return;
        const state = `${summary.data.premium}:${summary.data.premiumUntil ?? ''}`;
        if (paidState.current !== state) {
            paidState.current = state;
            // Refresh only this signed-in user's household feature caches, without a billing loop.
            void cache.invalidateQueries({ predicate: q => q.queryKey[0] !== 'billing'
                && q.queryKey.includes(userId) && q.queryKey.includes(householdId) });
        }
    }, [summary.data, cache, userId, householdId]);
    const refresh = async () => {
        setPollExpired(false); setWatchEpoch(value => value + 1);
        await cache.invalidateQueries({ queryKey: billingKeys.all(userId) });
        await household.refetch();
    };
    const manualRefresh = useMutation({ mutationFn: refresh });
    const action = useMutation({
        retry: false, gcTime: 0,
        mutationFn: async (target: Action) => {
            switch (target.kind) {
                case 'beta': return billingActions.engagement(householdId, target.withdrawId ? 'premium_beta_withdrawn' : 'premium_beta_requested', target.withdrawId);
                case 'interest': return billingActions.engagement(householdId, target.response);
                case 'nominate': return billingActions.nominate(householdId, target.id, target.version);
                case 'accept': return billingActions.accept(householdId, target.version);
                case 'cancel': return billingActions.cancel(householdId, target.id);
                case 'cancelCheckout': return billingActions.cancelCheckout(target.id);
                case 'portal': {
                    const result = await billingActions.portal(target.id);
                    if (!isCurrentSession()) return;
                    window.location.assign(hostedBillingUrl(result.url, 'portal'));
                    return;
                }
                case 'selfCheckout':
                case 'checkout': {
                    const result = target.kind === 'selfCheckout'
                        ? await startSelfCheckout(householdId, target.id, userId, target.version, isCurrentSession)
                        : await billingActions.create(householdId);
                    if (!isCurrentSession() || !result) return;
                    if (result.householdId !== householdId) throw new Error('Unrelated checkout');
                    setLocalCheckoutId(result.id);
                    rememberCheckout(userId, result.id);
                    if (result.checkoutUrl) window.location.assign(hostedBillingUrl(result.checkoutUrl, 'checkout'));
                    return;
                }
            }
        },
        onMutate: () => { setError(''); setNotice(''); },
        onSuccess: async (_, target) => {
            if (!isCurrentSession()) return;
            setChoice(undefined);
            if (target.kind === 'interest' || target.kind === 'beta') {
                await cache.invalidateQueries({ queryKey: billingKeys.all(userId) });
                return;
            }
            setNotice(t(target.kind === 'checkout' || target.kind === 'selfCheckout' ? 'billing.confirming' : target.kind === 'cancel' || target.kind === 'cancelCheckout' ? 'billing.cancelled' : 'billing.saved'));
            await refresh();
        },
        onError: async failure => {
            if (!isCurrentSession()) return;
            setChoice(undefined);
            setError(t(failure instanceof ApiError && failure.code === 'billing_changed' ? 'billing.changed' : 'billing.error'));
            await cache.invalidateQueries({ queryKey: billingKeys.all(userId) });
        },
    });
    const locale = i18n.resolvedLanguage ?? i18n.language;
    const price = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(9.90);
    const plannedPrice = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', currencyDisplay: 'code' }).format(9.90);
    const date = (value: string | null | undefined) => value ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : t('billing.dateUnknown');
    const view = summary.data;
    const answered = !!view?.premiumInterestRegistered || !!view?.premiumInterestDeclined;
    const asking = !!view?.canRegisterPremiumInterest && !answered;
    useEffect(() => {
        if (asking) void billingActions.engagement(householdId, 'premium_question_shown').catch(() => undefined);
    }, [asking, householdId]);
    const busy = action.isPending || manualRefresh.isPending;
    // Polling keeps the last verified view usable; versioned mutations still reject stale changes.
    const writable = !!view && !summary.isError && !busy;
    const unrelated = !!checkout.data && checkout.data.householdId !== householdId;
    const verifiedReturn = search.billing === 'success' && !unrelated && checkout.data?.householdId === householdId
        && checkout.data.status === 'Completed' && view?.premium && !!view.paidThrough;
    const pending = !unrelated && (checkoutId && checkout.data && ['Pending', 'Open'].includes(checkout.data.status) || view?.status === 'Pending');
    const otherMembers = household.data?.members.filter(member => !member.isCurrentUser) ?? [];
    const selected = otherMembers.find(member => member.id === memberId);
    const title = choice?.kind === 'nominate' ? t('billing.nominateConfirm', { name: choice.name })
        : t('billing.' + (choice?.kind === 'accept' ? 'acceptConfirm' : choice?.kind === 'checkout' || choice?.kind === 'selfCheckout' ? 'purchaseConfirm' : choice?.kind === 'cancelCheckout' ? 'cancelCheckoutConfirm' : 'cancelConfirm'));
    const consent = choice?.kind === 'nominate' ? t('billing.nominateConsent') : choice?.kind === 'accept' ? t('billing.acceptConsent')
        : choice?.kind === 'checkout' || choice?.kind === 'selfCheckout' ? t('billing.purchaseConsent', { price }) : choice?.kind === 'cancelCheckout' ? t('billing.checkoutCancelConsent') : t('billing.cancelConsent');
    const Comparison = view?.premium ? 'details' : 'section';

    return <div className="mx-auto max-w-6xl space-y-5 text-[#152033] dark:text-[#F3F6FA]">
        <header className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="flex items-center gap-2 text-2xl font-bold" aria-label={t('billing.title')}>
                <span className="text-amber-600 dark:text-amber-300"><ConceptIcon name="crown" /></span>{t('billing.title')}
                <InfoPopover label={t('billing.title')}>{t('billing.description')}</InfoPopover>
            </h2>
            <div className="flex flex-wrap gap-2">
                <AverioButton disabled={summary.isPending || busy} onClick={() => manualRefresh.mutate()}>{t('billing.refresh')}</AverioButton></div>
        </header>
        {summary.isPending && <p role="status">{t('billing.loading')}</p>}
        {(summary.isError || household.isError) && <AverioCard className="space-y-3 p-5"><p role="alert">{t('billing.loadError')}</p><AverioButton disabled={busy} onClick={() => manualRefresh.mutate()}>{t('billing.retry')}</AverioButton></AverioCard>}
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
        {notice && <p role="status" className="text-sm text-emerald-800 dark:text-emerald-200">{notice}</p>}
        {view && <>
            {view.billingEnvironment === 'sandbox' && view.checkoutEnabled && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-100">{t('billing.sandbox')}</p>}
            {(view.canRequestPremiumBeta || view.premiumBetaRequested) &&
                <AverioCard role="region" aria-labelledby="beta-title" className="space-y-3 p-5 sm:p-6">
                    <h3 id="beta-title" className="text-xl font-bold">{t('billing.betaTitle')}</h3>
                    <p className="text-sm">{t(view.receiptScanningEnabled ? 'billing.betaOffer' : 'billing.betaOfferReports')}</p>
                    <p className="font-semibold text-emerald-800 dark:text-emerald-200">{t('billing.plannedPrice', { price: plannedPrice })}</p>
                    <p id="beta-terms" className="max-w-3xl text-sm">{t('billing.betaTerms')}</p>
                    <div role="status" className="font-semibold text-emerald-800 dark:text-emerald-200">
                        {view.premiumBetaRequested && t('billing.betaRequested')}
                    </div>
                    {view.withdrawableBetaRequestId && <AverioButton disabled={!writable}
                        onClick={() => action.mutate({ kind: 'beta', withdrawId: view.withdrawableBetaRequestId! })}>
                        {t('billing.withdrawBeta')}
                    </AverioButton>}
                    {view.canRequestPremiumBeta &&
                        <AverioButton variant="primary" className="w-full sm:w-auto" disabled={!writable}
                            aria-describedby="beta-terms" onClick={() => action.mutate({ kind: 'beta' })}>
                            {t(action.isPending ? 'billing.busy' : 'billing.requestBeta')}
                        </AverioButton>}
                </AverioCard>}
            {(asking || answered) &&
                <AverioCard role="region" aria-labelledby="interest-title" className="flex flex-col gap-4 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
                    <div className="max-w-2xl space-y-2">
                        <h3 id="interest-title" className="text-lg font-bold" aria-live="polite">
                            {t(view.premiumInterestRegistered ? 'billing.interestSaved' : view.premiumInterestDeclined ? 'billing.declined' : 'billing.interestTitle')}
                        </h3>
                        <p className="font-semibold text-emerald-800 dark:text-emerald-200">{t('billing.plannedPrice', { price: plannedPrice })}</p>
                        <p id="interest-terms" className="text-sm">{t('billing.interestTerms')}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {answered ? <AverioButton disabled={!writable}
                            onClick={() => action.mutate({ kind: 'interest', response: 'premium_interest_withdrawn' })}>
                            {t(view.premiumInterestRegistered ? 'billing.withdrawInterest' : 'billing.clearResponse')}
                        </AverioButton> : <>
                            <AverioButton variant={view.canRequestPremiumBeta ? 'secondary' : 'primary'} disabled={!writable}
                                aria-describedby="interest-terms" onClick={() => action.mutate({ kind: 'interest', response: 'premium_interest' })}>
                                {t('billing.registerInterest')}
                            </AverioButton>
                            <AverioButton disabled={!writable} aria-describedby="interest-terms"
                                onClick={() => action.mutate({ kind: 'interest', response: 'premium_interest_declined' })}>
                                {t('billing.noThanks')}
                            </AverioButton>
                        </>}
                    </div>
                </AverioCard>}
            {search.billing && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm dark:border-emerald-800 dark:bg-emerald-950">
                {unrelated ? t('billing.differentHousehold') : verifiedReturn ? t('billing.confirmed') : search.billing === 'cancel' ? t('billing.returnCancel') : t('billing.returned')}
            </div>}
            <AverioCard role="region" aria-labelledby="household-plan-title" className="space-y-5 p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 id="household-plan-title" className="text-lg font-bold">{t('billing.plan')}</h3>
                    <p className="mt-2 text-2xl font-bold">{t(view.premium ? 'billing.active' : 'billing.inactive')}</p></div>
                    <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100">{view.premium && <ConceptIcon name="crown" />}{t(view.premium ? 'billing.premium' : 'billing.free')}</span></div>
                <dl className="grid gap-4 text-sm sm:grid-cols-3">
                    <>{(view.premium || view.accessUntil) && <div><dt className="text-slate-600 dark:text-slate-300">{t('billing.until')}</dt><dd className="mt-1 font-semibold">{view.premium && !view.premiumUntil ? t('billing.noExpiry') : date(view.premium ? view.premiumUntil : view.accessUntil)}</dd></div>}</>
                    {view.paidThrough && <div><dt className="text-slate-600 dark:text-slate-300">{t('billing.paidThrough')}</dt><dd className="mt-1 font-semibold">{date(view.paidThrough)}</dd></div>}
                    {view.receiptScanningEnabled && <div><dt className="text-slate-600 dark:text-slate-300">{t('billing.currentAllowance')}</dt><dd className="mt-1 flex items-center gap-1 font-semibold">{t(view.receiptMonthlyLimit === null ? 'billing.unlimited' : 'billing.receiptLimit', { count: view.receiptMonthlyLimit })}{view.receiptMonthlyLimit === null && <InfoPopover label={t('billing.unlimited')}>{t('billing.dailyHelp', { count: view.receiptDailyUploadLimit ?? 20 })}</InfoPopover>}</dd></div>}
                </dl>
                <p className="text-sm font-semibold">{view.status === 'Active' && !view.premium ? t('billing.renewalPending') : t('billing.status.' + view.status, { defaultValue: t('billing.statusUnknown') })}</p>
                {view.premium && !view.paidThrough && <div className="flex items-center gap-1"><p className="text-sm">{t('billing.grant')}</p><InfoPopover label={t('billing.plan')}>{t('billing.grantHelp')}</InfoPopover></div>}
                {view.status === 'PastDue' && <p role="status" className="text-sm text-amber-800 dark:text-amber-200">{t('billing.paymentIssue')}</p>}
                {view.status === 'PastDue' && <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">{t(view.accessUntil && new Date(view.accessUntil).getTime() > summary.dataUpdatedAt ? 'billing.graceDeadline' : 'billing.graceEnded', { date: date(view.accessUntil) })}</p>}
                {view.cancellationRequested && <p role="status" className="text-sm">{t(view.cancellationConfirmed ? 'billing.cancelConfirmed' : 'billing.cancelPending')}</p>}
                <div className="flex flex-wrap gap-2">
                    {view.subscriptionId && view.payerUserId === userId && <Link to="/purchases" className={buttonLink}>{t('billing.manageSubscription')}</Link>}
                    {view.canStartCheckout && <AverioButton variant="primary" disabled={!writable} onClick={() => setChoice({ kind: 'checkout' })}><ConceptIcon name="crown" />{t(view.currentCheckoutId ? 'billing.continueCheckout' : 'billing.upgrade')}</AverioButton>}
                    {view.canOpenPortal && view.subscriptionId && <AverioButton variant={view.status === 'PastDue' ? 'primary' : 'secondary'} disabled={!writable} onClick={() => action.mutate({ kind: 'portal', id: view.subscriptionId! })}>{t(view.status === 'PastDue' ? 'billing.updatePayment' : 'billing.portal')}</AverioButton>}
                    {view.canRequestCancellation && view.subscriptionId && <AverioButton disabled={!writable} onClick={() => setChoice({ kind: 'cancel', id: view.subscriptionId! })}>{t('billing.cancel')}</AverioButton>}
                </div>
                {view.status === 'PastDue' && !view.canOpenPortal && <p className="text-sm">{t('billing.payerRecovery')}</p>}
                {view.receiptScanningEnabled && <div className="flex items-center gap-1 rounded-xl bg-emerald-50 p-4 dark:bg-emerald-950"><p className="font-semibold">{t('billing.receiptValue', { count: view.successfulReceiptScans ?? 0 })}</p><InfoPopover label={t('billing.currentAllowance')}>{t('billing.usagePeriod', { date: date(view.receiptUsageMonth) })}</InfoPopover></div>}
                {!view.receiptScanningEnabled && <p className="text-sm">{t('billing.scanningUnavailable')}</p>}
                {view.premium && <Link to="/app/statistics" className={buttonLink}>{t('billing.useInsights')}</Link>}
                <Comparison aria-label={t('billing.compare')} className="space-y-4 border-t border-slate-200 pt-5 dark:border-slate-700">
                    {view.premium ? <summary className="min-h-11 cursor-pointer rounded-lg py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-emerald-500">{t('billing.compare')}</summary> : <h3 className="text-lg font-bold">{t('billing.compare')}</h3>}
                    <div className="grid gap-5 sm:grid-cols-2"><section className="space-y-3"><h4 className="flex flex-wrap items-center gap-2 font-bold">{t('billing.free')}{!view.premium && <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">{t('billing.currentPlan')}</span>}</h4><ul className="space-y-2 text-sm">{['basic', 'goals', 'sharing', 'allowance'].filter(key => key !== 'allowance' || view.receiptScanningEnabled).map(key => <li key={key} className="flex items-start gap-2"><ConceptIcon name="check" />{t('billing.' + key)}</li>)}</ul></section>
                        <section className="space-y-3"><h4 className="flex items-center gap-2 font-bold"><span className="text-amber-600 dark:text-amber-300"><ConceptIcon name="crown" /></span>{t('billing.premium')}{view.premium && <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">{t('billing.currentPlan')}</span>}</h4>
                            <p className="text-xl font-bold">{view.checkoutEnabled ? t('billing.monthly', { price }) : t('billing.plannedPrice', { price: plannedPrice })}</p>
                            {view.checkoutEnabled && <p className="text-xs text-slate-600 dark:text-slate-300">{t('billing.taxes')}</p>}
                            <ul className="space-y-2 text-sm">{['unlimited', 'insights', 'exports'].filter(key => key !== 'unlimited' || view.receiptScanningEnabled).map(key => <li className="flex items-center gap-2" key={key}><ConceptIcon name="check" /><span>{t('billing.' + key)}</span>{key === 'unlimited' && <InfoPopover label={t('billing.unlimited')}>{t('billing.dailyHelp', { count: view.receiptDailyUploadLimit ?? 20 })}</InfoPopover>}</li>)}</ul></section></div>
                    <AverioButton aria-expanded={preview} onClick={() => { setPreview(value => !value); if (!preview) void billingActions.engagement(householdId, 'benefit_preview').catch(() => undefined); }}>{t('billing.preview')}</AverioButton>
                    {preview && <div className="space-y-4 rounded-xl border border-emerald-200 p-4 dark:border-emerald-800"><p className="text-xs font-semibold">{t('billing.previewExample')}</p>
                        {['previewCompare', 'previewForecast', 'previewExport'].map(key => <section key={key}><h4 className="flex items-center gap-1 font-bold" aria-label={t('billing.' + key)}>{t('billing.' + key)}<InfoPopover label={t('billing.' + key)}>{t('billing.' + key + 'Help')}</InfoPopover></h4></section>)}
                        <div className="space-y-2 text-sm"><div className="flex justify-between gap-2"><span>{t('billing.previousMonth')}</span><span>{new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(600)}</span></div><div className="h-3 w-full rounded bg-slate-300 dark:bg-slate-600" /><div className="flex justify-between gap-2"><span>{t('billing.currentMonth')}</span><span>{new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(480)}</span></div><div className="h-3 w-4/5 rounded bg-emerald-500" /></div>
                    </div>}
                </Comparison>
            </AverioCard>
            {view.checkoutEnabled && !!checkoutId && !unrelated && <AverioCard className="space-y-3 p-5">
                <h3 className="font-bold">{t('billing.checkout')}</h3>
                {checkout.isError ? <p role="alert">{t('billing.loadError')}</p> : <p>{t('billing.status.' + (checkout.data?.status ?? view.currentCheckoutStatus ?? 'Pending'), { defaultValue: t('billing.statusUnknown') })}</p>}
                {(checkout.data?.status === 'NeedsReview' || view.currentCheckoutStatus === 'NeedsReview') && <p role="status">{t('billing.review')} <Link to="/contact" className={buttonLink}>{t('billing.support')}</Link></p>}
                {pending && <p role="status">{t(pollExpired ? 'billing.delayed' : 'billing.confirming')}</p>}
                {view.checkoutEnabled && !checkout.isError && (view.currentCheckoutId === checkoutId || checkout.data?.status === 'Open' || checkout.data?.status === 'Pending')
                    && <AverioButton disabled={!writable} onClick={() => setChoice({ kind: 'cancelCheckout', id: checkoutId })}>{t('billing.cancelCheckout')}</AverioButton>}
            </AverioCard>}
            {view.checkoutEnabled && <AverioCard className="space-y-4 p-5 sm:p-6">
                    <h3 className="text-lg font-bold" aria-label={t('billing.manager')}>{t('billing.manager')} <InfoPopover label={t('billing.manager')}>{t('billing.managerHelp')}</InfoPopover></h3>
                    {(view.status === 'Free' || view.status === 'Pending' || view.canStartCheckout || view.canAccept) && <ol className="grid gap-2 text-sm" aria-label={t('billing.setupTitle')}>{['setupChoose', 'setupAccept', 'setupPay'].map((key, index) => {
                        const step = view.isBillingManager ? 2 : view.canAccept ? 1 : 0;
                        return <li key={key} aria-current={index === step ? 'step' : undefined} className={index === step ? 'rounded-xl border-l-4 border-emerald-500 bg-emerald-50 p-3 font-semibold dark:bg-emerald-950' : 'p-3 text-slate-600 dark:text-slate-300'}>{index + 1}. {t('billing.' + key)}</li>;
                    })}</ol>}
                    <dl className="space-y-3 text-sm"><div><dt className="text-slate-600 dark:text-slate-300">{t('billing.managerName')}</dt><dd className="mt-1 font-semibold">{view.isBillingManager ? t('billing.youManage') : view.managerDisplayName ?? t('billing.unset')}</dd></div>
                        {view.nomineeDisplayName && <div><dt className="text-slate-600 dark:text-slate-300">{t('billing.nominee')}</dt><dd className="mt-1 font-semibold">{view.nomineeDisplayName}</dd></div>}</dl>
                    {view.canAccept && <AverioButton variant="primary" disabled={!writable} onClick={() => setChoice({ kind: 'accept', version: view.version })}>{t('billing.accept')}</AverioButton>}
                    {view.status === 'Free' && view.checkoutEnabled && view.canNominate && !view.isBillingManager && household.data?.members.some(member => member.isCurrentUser) && <AverioButton variant="primary" disabled={!writable || household.isError} onClick={() => {
                        const self = household.data?.members.find(member => member.isCurrentUser);
                        if (self) setChoice({ kind: 'selfCheckout', id: self.id, version: view.version });
                    }}>{t('billing.payMyself')}</AverioButton>}
                    {view.canNominate && otherMembers.length > 0 && <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (selected) setChoice({ kind: 'nominate', id: selected.id, version: view.version, name: selected.displayName ?? t('householdSettings.unnamedMember') }); }}>
                        <AverioField>{t('billing.choose')}<AverioSelect value={memberId} required disabled={!writable || household.isError} onChange={event => setMemberId(event.target.value)}><option value="">{t('billing.choose')}</option>
                            {otherMembers.map(member => <option value={member.id} key={member.id}>{member.displayName ?? t('householdSettings.unnamedMember')}</option>)}</AverioSelect></AverioField>
                        <AverioButton type="submit" disabled={!selected || !writable || household.isError}>{t('billing.nominate')}</AverioButton>
                    </form>}
                    {!view.isBillingManager && !view.canAccept && view.status === 'Free' && <p className="text-sm">{t(view.canNominate ? 'billing.ownerWait' : 'billing.memberWait')}</p>}
                    {view.status !== 'Free' && <p className="text-sm">{t('billing.existingPayer')}</p>}
            </AverioCard>}
        </>}
        {choice && <AverioDialog open animated title={title} closeLabel={t('billing.close')} busy={busy} onDismiss={() => setChoice(undefined)}
            actions={<><AverioButton disabled={busy} onClick={() => setChoice(undefined)}>{t('billing.close')}</AverioButton><AverioButton variant={choice.kind === 'cancel' || choice.kind === 'cancelCheckout' ? 'danger' : 'primary'} disabled={busy} onClick={() => action.mutate(choice)}>{t(busy ? 'billing.busy' : choice.kind === 'checkout' || choice.kind === 'selfCheckout' ? 'billing.checkoutAction' : 'billing.confirm')}</AverioButton></>}>
            {choice.kind === 'selfCheckout' && <p className="mb-3">{t('billing.selfPayConsent')}</p>}
            <p>{consent}</p>
            {(choice.kind === 'checkout' || choice.kind === 'selfCheckout') && view?.premium && <p className="mt-3 font-semibold">{t('billing.grantHelp')}</p>}
        </AverioDialog>}
    </div>;
}
