import { createFileRoute } from '@tanstack/react-router';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { GoalsPage } from '../features/goals/GoalsPage';

export const Route = createFileRoute('/_authenticated/app/goals')({ component: GoalsRoute });

function GoalsRoute() {
    const auth = useAuth();
    if (auth.status !== 'authenticated' || !auth.user || auth.user.onboardingRequired) return null;
    return <GoalsPage userId={auth.user.userId} householdId={auth.user.household.householdId} />;
}
