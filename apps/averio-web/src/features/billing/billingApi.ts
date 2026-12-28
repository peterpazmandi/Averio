import { queryOptions } from '@tanstack/react-query';
import { BillingApi, HouseholdCheckoutsApi, PayerBillingApi, StripeCheckoutsApi, StripePortalApi } from '../../shared/api/generated';
import { generatedApiConfiguration } from '../../shared/api/generatedApiConfiguration';
import { ApiError } from '../../shared/api/ApiError';

const household = new BillingApi(generatedApiConfiguration);
const checkout = new HouseholdCheckoutsApi(generatedApiConfiguration);
const checkouts = new StripeCheckoutsApi(generatedApiConfiguration);
const purchases = new PayerBillingApi(generatedApiConfiguration);
const portal = new StripePortalApi(generatedApiConfiguration);

export const billingKeys = {
    all: (userId: string) => ['billing', userId] as const,
    household: (userId: string, householdId: string) => ['billing', userId, 'household', householdId] as const,
    checkout: (userId: string, id: string) => ['billing', userId, 'checkout', id] as const,
    purchases: (userId: string) => ['billing', userId, 'purchases'] as const,
};
export const billingQueries = {
    household: (userId: string, householdId: string) => queryOptions({
        queryKey: billingKeys.household(userId, householdId),
        queryFn: ({ signal }) => household.apiV1HouseholdsHouseholdIdBillingGet({ householdId }, { signal }),
        staleTime: 0, retry: false,
    }),
    checkout: (userId: string, id: string) => queryOptions({
        queryKey: billingKeys.checkout(userId, id),
        queryFn: ({ signal }) => checkouts.apiV1BillingCheckoutsIdGet({ id }, { signal }),
        staleTime: 0, retry: false,
    }),
};
export const billingActions = {
    engagement: (householdId: string, stage: 'upgrade_viewed' | 'benefit_preview' | 'premium_beta_requested' | 'premium_beta_withdrawn' | 'premium_question_shown' | 'premium_interest_declined' | 'premium_interest' | 'premium_interest_withdrawn', requestId?: string) => household.apiV1HouseholdsHouseholdIdBillingEngagementPost({ householdId, billingEngagementRequest: { stage, requestId } }),
    nominate: (householdId: string, memberId: string, expectedVersion: string) => household.apiV1HouseholdsHouseholdIdBillingManagerNominationPut({ householdId, billingNominationRequest: { memberId, expectedVersion } }),
    accept: (householdId: string, expectedVersion: string) => household.apiV1HouseholdsHouseholdIdBillingManagerPut({ householdId, billingAcceptanceRequest: { expectedVersion } }),
    create: (householdId: string) => checkout.apiV1HouseholdsHouseholdIdBillingCheckoutsPost({ householdId }),
    cancelCheckout: (id: string) => checkouts.apiV1BillingCheckoutsIdCancellationRequestsPost({ id }),
    cancel: (householdId: string, subscriptionId: string) => household.apiV1HouseholdsHouseholdIdBillingCancellationRequestsPost({ householdId, billingCancellationRequest: { subscriptionId } }),
    purchases: (skip: number, signal?: AbortSignal) => purchases.apiV1BillingPurchasesGet({ skip }, { signal }),
    cancelPurchase: (id: string) => purchases.apiV1BillingPurchasesIdCancellationRequestsPost({ id }),
    portal: (id: string) => portal.apiV1BillingPurchasesIdPortalSessionsPost({ id }),
};

/** One explicit consent covers self-nomination, acceptance and opening checkout. */
export async function startSelfCheckout(householdId: string, memberId: string, userId: string,
    expectedVersion: string, isCurrentSession: () => boolean) {
    if (!isCurrentSession()) return;
    await billingActions.nominate(householdId, memberId, expectedVersion);
    if (!isCurrentSession()) return;
    const nominated = await household.apiV1HouseholdsHouseholdIdBillingGet({ householdId });
    if (!isCurrentSession()) return;
    if (!nominated.canAccept || nominated.nomineeUserId !== userId || !nominated.checkoutEnabled)
        throw new ApiError('Billing changed', 409, 'billing_changed');
    await billingActions.accept(householdId, nominated.version);
    if (!isCurrentSession()) return;
    const accepted = await household.apiV1HouseholdsHouseholdIdBillingGet({ householdId });
    if (!isCurrentSession()) return;
    if (!accepted.isBillingManager || accepted.managerUserId !== userId || !accepted.canStartCheckout)
        throw new ApiError('Billing changed', 409, 'billing_changed');
    return billingActions.create(householdId);
}

// Never accept a redirect target from route search, local storage or a provider error message.
export function hostedBillingUrl(value: string, destination: 'checkout' | 'portal') {
    const url = new URL(value);
    const host = destination === 'checkout' ? 'checkout.stripe.com' : 'billing.stripe.com';
    if (url.protocol !== 'https:' || url.hostname !== host || url.username || url.password || (url.port && url.port !== '443'))
        throw new Error('Invalid hosted billing destination');
    return url.href;
}
export function billingSearch(search: Record<string, unknown>): { billing?: string; checkout?: string } {
    return {
        billing: typeof search.billing === 'string' && ['success', 'cancel', 'return'].includes(search.billing) ? search.billing : undefined,
        checkout: typeof search.checkout === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.checkout) ? search.checkout : undefined,
    };
}

// Store only an opaque, user-scoped attempt ID. Hosted URLs and payment details never enter storage.
export function rememberCheckout(userId: string, id: string) {
    try { sessionStorage.setItem('averio:billing-checkout:' + userId, id); } catch { /* Billing still works with storage disabled. */ }
}
export function storedCheckout(userId: string) {
    try { return billingSearch({ checkout: sessionStorage.getItem('averio:billing-checkout:' + userId) }).checkout; } catch { return undefined; }
}
