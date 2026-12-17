import { createFileRoute } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { getAuthenticatedUser } from '../features/authentication/api/authGuard';
import { PurchasesPage } from '../features/billing/PurchasesPage';
import { billingSearch } from '../features/billing/billingApi';

export const Route = createFileRoute('/_authenticated/purchases')({
    beforeLoad: async ({ context, location }) => { await getAuthenticatedUser(context.queryClient, location.href); },
    validateSearch: billingSearch, component: PurchasesRoute,
});
function PurchasesRoute() {
    const auth = useAuth();
    const { t } = useTranslation();
    const search = Route.useSearch();
    if (auth.status !== 'authenticated' || !auth.user) return <p role="status">{t('billing.loading')}</p>;
    return <PurchasesPage key={auth.user.userId} userId={auth.user.userId} onboardingRequired={auth.user.onboardingRequired} returned={search.billing === 'return'} />;
}
