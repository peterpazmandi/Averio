import { createFileRoute } from '@tanstack/react-router';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { MoneyBackPage } from '../features/money-back/MoneyBackPage';
export const Route = createFileRoute('/_authenticated/app/money-back')({
    validateSearch: (search: Record<string, unknown>): { claim?: string } => ({
        claim: typeof search.claim === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.claim) ? search.claim : undefined,
    }),
    component: MoneyBackRoute,
});
function MoneyBackRoute() {
    const auth = useAuth();
    const { claim } = Route.useSearch();
    const navigate = Route.useNavigate();
    if (auth.status !== 'authenticated' || !auth.user || auth.user.onboardingRequired) return null;
    return <MoneyBackPage key={auth.user.userId + auth.user.household.householdId} userId={auth.user.userId}
        householdId={auth.user.household.householdId} claimId={claim}
        onClearClaim={() => void navigate({ search: { claim: undefined } })} />;
}
