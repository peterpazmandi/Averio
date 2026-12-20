import { createFileRoute, redirect, Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { getAuthenticatedUser } from '../features/authentication/api/authGuard';
import { OnboardingPage } from '../features/onboarding/components/OnboardingPage';

export const Route = createFileRoute(
    '/_authenticated/onboarding',
)({
    beforeLoad: async ({ context }) => {
        const user = await getAuthenticatedUser(
            context.queryClient,
        );

        if (!user.onboardingRequired) {
            throw redirect({
                to: '/app',
            });
        }
    },

    component: OnboardingWithPurchases,
});

function OnboardingWithPurchases() {
    const { t } = useTranslation();
    return <><div className="flex justify-end px-4 py-2"><Link to="/purchases" className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-emerald-700 underline dark:text-emerald-300">{t('billing.purchases')}</Link></div><OnboardingPage /></>;
}
