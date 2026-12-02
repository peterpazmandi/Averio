import { createFileRoute } from '@tanstack/react-router';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { TransfersPage } from '../features/transfers/TransfersPage';

export const Route = createFileRoute('/_authenticated/app/transfers')({
    validateSearch: (search: Record<string, unknown>): { transfer?: string } => ({
        transfer: typeof search.transfer === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.transfer)
            ? search.transfer : undefined,
    }),
    component: TransfersRoute,
});

function TransfersRoute() {
    const auth = useAuth();
    const { transfer } = Route.useSearch();
    const navigate = Route.useNavigate();
    if (auth.status !== 'authenticated' || !auth.user || auth.user.onboardingRequired) return null;
    return <TransfersPage userId={auth.user.userId} householdId={auth.user.household.householdId}
        focusedTransferId={transfer} onClearFocus={() => void navigate({ search: { transfer: undefined } })} />;
}
