import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import '../../src/i18n';
import '../../src/index.css';
import '../../src/shared/styles/concept.css';
import { PremiumPage } from '../../src/features/billing/PremiumPage';
import { PurchasesPage } from '../../src/features/billing/PurchasesPage';
import { billingSearch } from '../../src/features/billing/billingApi';
import { ThemeProvider } from '../../src/shared/theme/ThemeProvider';
import { useState } from 'react';
import { clearCsrfToken } from '../../src/shared/api/csrf';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const search = new URLSearchParams(location.search);
export function Fixture() {
    const [visible, setVisible] = useState(true);
    return <ThemeProvider><QueryClientProvider client={client}>
        {search.has('recovery') && <><button onClick={() => setVisible(false)}>Leave billing page</button><button onClick={clearCsrfToken}>Change session</button></>}
        {!visible ? <p>Another app page</p> : search.has('purchases') ? <PurchasesPage userId="user" onboardingRequired returned={search.has('billing')} />
            : <main className="p-4"><PremiumPage userId="user" householdId="home" search={billingSearch(Object.fromEntries(search))} /></main>}
    </QueryClientProvider></ThemeProvider>;
}
const rootRoute = createRootRoute({ component: Fixture });
const router = createRouter({ routeTree: rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: '/tests/fixtures/billing.html' }),
]) });
createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />);
