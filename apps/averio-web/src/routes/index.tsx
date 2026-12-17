import { createFileRoute, Navigate, useLocation } from '@tanstack/react-router';

import { useAuth } from '../features/authentication/context/AuthProvider';
import { billingSearch, storedCheckout } from '../features/billing/billingApi';
import { LandingPage } from '../features/landing/LandingPage';

export const Route = createFileRoute('/')({
    validateSearch: billingSearch,
    component: HomePage,
});

function HomePage() {
    const { status, user } = useAuth();
    const search = Route.useSearch();
    const hash = useLocation({ select: location => location.hash });
    // Explicit public section links remain available even with an active session.
    const publicSection = ['main-content', 'top', 'why-averio', 'features', 'how-it-works', 'faq'].includes(hash);

    if (status === 'anonymous' && search.billing) {
        return <Navigate to="/login" search={{ redirect: `/?billing=${search.billing}` }} replace />;
    }

    if (status === 'authenticated' && user && search.billing) {
        if (search.billing === 'return' || user.onboardingRequired)
            return <Navigate to="/purchases" search={{ billing: 'return', checkout: undefined }} replace />;
        return <Navigate to="/app/premium" search={{ billing: search.billing, checkout: storedCheckout(user.userId) }} replace />;
    }

    // AuthProvider checks the session in the background. Public content must
    // render immediately even if that request is slow or never settles.
    if (status === 'authenticated' && user && !publicSection) {
        return (
            <Navigate
                to={user.onboardingRequired ? '/onboarding' : '/app'}
                search={{ redirect: undefined }}
                replace
            />
        );
    }

    return <LandingPage />;
}

