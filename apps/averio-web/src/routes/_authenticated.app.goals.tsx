import { createFileRoute } from '@tanstack/react-router';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { GoalsPage, type GoalTab } from '../features/goals/GoalsPage';

export const Route = createFileRoute('/_authenticated/app/goals')({
    validateSearch: (search: Record<string, unknown>): { goal?: string; tab?: GoalTab } => ({
        goal: typeof search.goal === 'string' ? search.goal : undefined,
        tab: search.tab === 'automation' || search.tab === 'activity' ? search.tab : undefined,
    }),
    component: GoalsRoute,
});

function GoalsRoute() {
    const auth = useAuth();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    if (auth.status !== 'authenticated' || !auth.user || auth.user.onboardingRequired) return null;
    return <GoalsPage key={auth.user.household.householdId} userId={auth.user.userId} householdId={auth.user.household.householdId}
        selectedGoalId={search.goal} tab={search.tab ?? 'overview'}
        onSelectGoal={goal => void navigate({ search: { goal } })}
        onSelectTab={tab => void navigate({ search: { goal: search.goal, tab }, replace: true })} />;
}
