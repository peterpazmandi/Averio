import assert from 'node:assert/strict';

const response = await fetch(`${process.env.OPENAPI_BASE_URL ?? 'http://localhost:5180'}/openapi/v1.json`);
assert.equal(response.status, 200);
const document = await response.json();
const resolve = schema => schema.$ref
    ? schema.$ref.slice(2).split('/').reduce((value, key) => value[key], document)
    : schema;
const root = '/api/v1/households/{householdId}/billing';
const nomination = document.paths[root + '/manager-nomination'].put;
const consent = document.paths[root + '/manager'].put;
const fields = operation => resolve(operation.requestBody.content['application/json'].schema);
assert.ok(fields(nomination).required.includes('memberId'));
assert.ok(fields(nomination).required.includes('expectedVersion'));
assert.ok(fields(consent).required.includes('expectedVersion'));
assert.ok(document.paths[root + '/cancellation-requests'].post.responses['202']);
assert.ok(fields(document.paths[root + '/cancellation-requests'].post).required.includes('subscriptionId'));
assert.ok(document.paths['/api/v1/billing/purchases/{id}/cancellation-requests'].post.responses['202']);
const summary = resolve(document.paths[root].get.responses['200'].content['application/json'].schema);
assert.ok(summary.properties.canManageBilling);
assert.ok(summary.properties.canRequestCancellation);
assert.ok(summary.properties.cancellationConfirmed);
for (const name of ['premium', 'premiumUntil', 'paidThrough', 'receiptMonthlyLimit', 'checkoutEnabled',
    'billingEnvironment', 'canNominate', 'canAccept', 'isBillingManager', 'canStartCheckout', 'canOpenPortal',
    'managerDisplayName', 'nomineeDisplayName', 'currentCheckoutId', 'currentCheckoutStatus',
    'successfulReceiptScans', 'receiptUsageMonth', 'receiptDailyUploadLimit', 'receiptScanningEnabled', 'premiumInterestRegistered', 'premiumBetaRequested', 'canRegisterPremiumInterest', 'canRequestPremiumBeta', 'withdrawableBetaRequestId', 'premiumInterestDeclined'])
    assert.ok(summary.properties[name], `Missing household billing field: ${name}`);
const purchases = resolve(document.paths['/api/v1/billing/purchases'].get.responses['200'].content['application/json'].schema);
const purchase = resolve(purchases.items);
assert.ok(purchase.properties.householdLabel);
assert.ok(purchase.properties.accessUntil);
assert.ok(purchase.properties.canRequestCancellation);
assert.ok(purchase.properties.canOpenPortal && purchase.properties.isCurrent);
for (const schema of [summary, purchase]) {
    assert.equal(schema.properties.providerCustomerId, undefined);
    assert.equal(schema.properties.providerSubscriptionId, undefined);
    assert.equal(schema.properties.paymentMethod, undefined);
    assert.equal(schema.properties.card, undefined);
    assert.equal(schema.properties.cancellationMayBeResumed, undefined);
}
const acceptance = fields(document.paths['/api/v1/invitations/acceptances'].post);
assert.ok(acceptance.properties.billingCancellationAcknowledged);
const preview = resolve(document.paths['/api/v1/invitations/preview'].post.responses['200']
    .content['application/json'].schema);
const departure = resolve(preview.properties.departure.oneOf[0]);
assert.ok(departure.properties.willRequestSubscriptionCancellation);
assert.ok(departure.properties.subscriptionAccessUntil);
console.log('PASS billing consent, pending cancellation and private purchase contract');

const checkout = document.paths[root + '/checkouts'].post;
assert.ok(checkout.responses['200']);
assert.equal(checkout.requestBody, undefined);
const checkoutView = resolve(checkout.responses['200'].content['application/json'].schema);
assert.ok(checkoutView.properties.id && checkoutView.properties.status && checkoutView.properties.checkoutUrl);
assert.ok(checkoutView.properties.householdId, 'Return is bound to the authoritative household');
assert.equal(checkoutView.properties.providerCustomerId, undefined);
assert.ok(document.paths['/api/v1/billing/checkouts/{id}'].get);
assert.ok(document.paths['/api/v1/billing/checkouts/{id}/cancellation-requests'].post.responses['202']);
assert.ok(document.paths['/api/v1/billing/purchases/{id}/portal-sessions'].post.responses['200']);
assert.equal(document.paths['/api/v1/billing/stripe/events'], undefined, 'Provider webhook is excluded from browser client generation');
console.log('PASS Stripe checkout and self-only portal API contract');
