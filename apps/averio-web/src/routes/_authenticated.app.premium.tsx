import { createFileRoute } from '@tanstack/react-router';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { PremiumPage } from '../features/billing/PremiumPage';
import { billingSearch } from '../features/billing/billingApi';

export const Route = createFileRoute('/_authenticated/app/premium')({ validateSearch: billingSearch, component: PremiumRoute });
function PremiumRoute() {
    const auth = useAuth();
    const search = Route.useSearch();
    if (auth.status !== 'authenticated' || !auth.user || auth.user.onboardingRequired) return null;
    return <PremiumPage key={auth.user.userId + auth.user.household.householdId}
        userId={auth.user.userId} householdId={auth.user.household.householdId} search={search} />;
}
