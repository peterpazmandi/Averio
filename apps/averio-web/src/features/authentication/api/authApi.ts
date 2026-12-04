import type {
    CurrentUserResponse,
    LoginUserRequest,
    RegisterUserRequest,
    RegisterUserResponse,
    ResendEmailVerificationRequest,
    VerifyEmailRequest,
    RequestPasswordResetRequest,
    ResetPasswordRequest,
} from '../../../shared/api/generated';
import {
    apiFetch,
    apiFetchResponse,
} from '../../../shared/api/apiFetch';
import {
    clearCsrfToken,
} from '../../../shared/api/csrf';
import { clearActivityPreviews } from '../../notifications/activityPreviewPreference';
import { webPushApi } from '../../notifications/webPushApi';

export async function registerUser(
    request: RegisterUserRequest,
): Promise<RegisterUserResponse> {
    return await apiFetch<RegisterUserResponse>(
        '/api/v1/auth/register',
        {
            method: 'POST',
            body: JSON.stringify(request),
        },
    );
}

export async function loginUser(
    request: LoginUserRequest,
): Promise<{ requiresTwoFactor: boolean }> {
    const response = await apiFetchResponse(
        '/api/v1/auth/login',
        {
            method: 'POST',
            body: JSON.stringify(request),
        },
    );

    /*
     * Authentication identity changed.
     * Antiforgery request token should be refreshed.
     */
    clearCsrfToken();
    return response.status === 204 ? { requiresTwoFactor: false } : await response.json() as { requiresTwoFactor: boolean };
}

export async function loginWithTwoFactor(request: { code?: string; recoveryCode?: string; rememberMe: boolean }): Promise<void> {
    await apiFetch<void>('/api/v1/auth/login/two-factor', { method: 'POST', body: JSON.stringify(request) });
    clearCsrfToken();
}

export async function logoutUser(): Promise<void> {
    await clearActivityPreviews().catch(() => undefined);
    // Remove this browser's subscription while the authenticated cookie is still present.
    try {
        const registration = await navigator.serviceWorker?.getRegistration('/');
        const subscription = await registration?.pushManager.getSubscription();
        if (subscription) {
            try { await webPushApi.removeSubscription(subscription.endpoint); } finally { await subscription.unsubscribe(); }
        }
    } catch { /* Logout must still succeed if push cleanup is unavailable. */ }
    await apiFetch<void>(
        '/api/v1/auth/logout',
        {
            method: 'POST',
        },
    );

    clearCsrfToken();
}

export async function verifyEmail(
    request: VerifyEmailRequest,
): Promise<void> {
    await apiFetch<void>(
        '/api/v1/auth/email-verification',
        {
            method: 'POST',
            body: JSON.stringify(request),
        },
    );
}

export async function resendEmailVerification(
    request: ResendEmailVerificationRequest,
): Promise<void> {
    await apiFetch<void>(
        '/api/v1/auth/email-verification/resend',
        {
            method: 'POST',
            body: JSON.stringify(request),
        },
    );
}

export async function getCurrentUser(signal?: AbortSignal):
    Promise<CurrentUserResponse> {
    return await apiFetch<CurrentUserResponse>(
        '/api/v1/auth/me',
        { signal },
    );
}

export async function requestPasswordReset(
    request: RequestPasswordResetRequest,
): Promise<void> {
    await apiFetch<void>(
        '/api/v1/auth/password-reset-requests',
        {
            method: 'POST',
            body:
                JSON.stringify(
                    request,
                ),
        },
    );
}

export async function resetPassword(request: ResetPasswordRequest): Promise<void> {
    await apiFetch<void>('/api/v1/auth/password-resets', {
            method: 'POST',
            body:
                JSON.stringify(
                    request,
                ),
        },
    );
}

