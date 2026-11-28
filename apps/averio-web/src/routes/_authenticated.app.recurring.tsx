import { createFileRoute } from '@tanstack/react-router';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { RecurringPage } from '../features/recurring/RecurringPage';
export const Route = createFileRoute('/_authenticated/app/recurring')({
    validateSearch: (search: Record<string, unknown>): { rule?: string } => ({
        rule: typeof search.rule === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.rule) ? search.rule : undefined,
    }),
    component: RecurringRoute,
});
function RecurringRoute() {
    const auth = useAuth();
    const { rule } = Route.useSearch();
    const navigate = Route.useNavigate();
    if (auth.status !== 'authenticated' || !auth.user || auth.user.onboardingRequired) return null;
    return <RecurringPage key={auth.user.userId + auth.user.household.householdId} userId={auth.user.userId}
        householdId={auth.user.household.householdId} ruleId={rule}
        onClearRule={() => void navigate({ search: { rule: undefined } })} />;
}
