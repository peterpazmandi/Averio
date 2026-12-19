import { createFileRoute, Navigate } from '@tanstack/react-router';
import { useMutation } from '@tanstack/react-query';
import { AverioButton } from '../shared/components/ui/AverioButton';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { getAuthenticatedUser } from '../features/authentication/api/authGuard';
import { PurchasesPage } from '../features/billing/PurchasesPage';
import { billingSearch } from '../features/billing/billingApi';
import { AppShell } from '../shared/components/AppShell';

export const Route = createFileRoute('/_authenticated/purchases')({
    beforeLoad: async ({ context, location }) => { await getAuthenticatedUser(context.queryClient, location.href); },
    validateSearch: billingSearch, component: PurchasesRoute,
});
function PurchasesRoute() {
    const auth = useAuth();
    const { t } = useTranslation();
    const search = Route.useSearch();
    const retry = useMutation({ mutationFn: auth.refresh });
    if (auth.status === 'anonymous') return <Navigate to="/login" search={{ redirect: '/purchases' }} replace />;
    if (auth.status === 'error') return <main className="mx-auto max-w-lg space-y-4 p-6"><p role="alert">{t('billing.loadError')}</p><AverioButton disabled={retry.isPending} onClick={() => retry.mutate()}>{t('billing.retry')}</AverioButton></main>;
    if (auth.status !== 'authenticated' || !auth.user) return <p role="status">{t('billing.loading')}</p>;
    const user = auth.user;
    const embedded = !user.onboardingRequired && !!user.household.householdId;
    const page = <PurchasesPage key={user.userId} userId={user.userId} onboardingRequired={user.onboardingRequired} returned={search.billing === 'return'} embedded={embedded} />;
    return embedded ? <AppShell key={`${user.userId}:${user.household.householdId}`}>{page}</AppShell> : page;
}
