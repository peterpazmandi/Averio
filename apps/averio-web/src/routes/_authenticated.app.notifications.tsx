import { createFileRoute } from '@tanstack/react-router';
import { useAuth } from '../features/authentication/context/AuthProvider';
import { NotificationsPage } from '../features/notifications/NotificationsPage';

export const Route = createFileRoute('/_authenticated/app/notifications')({
    validateSearch: (search: Record<string, unknown>): { notificationId?: string } => ({
        notificationId: typeof search.notificationId === 'string'
            && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.notificationId)
            ? search.notificationId : undefined,
    }),
    component: NotificationsRoute,
});

function NotificationsRoute() {
    const auth = useAuth();
    const { notificationId } = Route.useSearch();
    const navigate = Route.useNavigate();
    if (auth.status !== 'authenticated' || !auth.user || auth.user.onboardingRequired) return null;
    return <NotificationsPage key={auth.user.userId + auth.user.household.householdId} userId={auth.user.userId}
        householdId={auth.user.household.householdId} focusedNotificationId={notificationId}
        onClearFocus={() => void navigate({ search: previous => ({ ...previous, notificationId: undefined }), replace: true })} />;
}

