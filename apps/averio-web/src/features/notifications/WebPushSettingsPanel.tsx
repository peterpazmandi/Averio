import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { webPushApi, applicationServerKey } from './webPushApi';
import { API_BASE_URL } from '../../shared/api/apiConfiguration';

import { clearActivityPreviews, hasActivityPreviews, setActivityPreviews } from './activityPreviewPreference';

type State = 'checking' | 'unsupported' | 'not-configured' | 'install-required' | 'denied' | 'off' | 'on' | 'busy' | 'error';

function isIosDevice(): boolean {
    return /iPhone|iPad|iPod/i.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
    return window.matchMedia('(display-mode: standalone)').matches
        || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isSupported(): boolean {
    return window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function WebPushSettingsPanel({ userId }: { userId: string }) {
    const { t } = useTranslation();
    const [state, setState] = useState<State>(() => {
        if (!isSupported()) return 'unsupported';
        if (isIosDevice() && !isStandalone()) return 'install-required';
        return Notification.permission === 'denied' ? 'denied' : 'checking';
    });
    const [showPreviews, setShowPreviews] = useState(false);
    const [savingPreview, setSavingPreview] = useState(false);
    const [error, setError] = useState(false);
    const [publicKey, setPublicKey] = useState<string>();

    useEffect(() => {
        if (state !== 'checking') return;
        let cancelled = false;
        void (async () => {
            const config = await webPushApi.publicKey();
            if (!config?.publicKey) { if (!cancelled) setState('not-configured'); return; }
            setPublicKey(config.publicKey);
            const registration = await navigator.serviceWorker.getRegistration('/');
            const subscription = await registration?.pushManager.getSubscription();
            const enabled = subscription && await hasActivityPreviews(userId).catch(() => false);
            if (!cancelled) {
                setShowPreviews(Boolean(enabled));
                setState(subscription ? 'on' : 'off');
            }
        })().catch(() => { if (!cancelled) setState('error'); });
        return () => { cancelled = true; };
    }, [state, userId]);

    async function enable() {
        setError(false);
        if (!publicKey) { setState('not-configured'); return; }
        setState('busy');
        try {
            // Permission must be requested directly from this explicit user action.
            const permission = Notification.permission === 'default'
                ? await Notification.requestPermission()
                : Notification.permission;
            if (permission !== 'granted') { setState(permission === 'denied' ? 'denied' : 'off'); return; }
            const registration = await navigator.serviceWorker.register(`/service-worker.js?api=${encodeURIComponent(API_BASE_URL)}`, { scope: '/' });
            const ready = await navigator.serviceWorker.ready;
            const activeRegistration = ready ?? registration;
            const subscription = await activeRegistration.pushManager.getSubscription()
                ?? await activeRegistration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(publicKey) });
            await clearActivityPreviews().catch(() => undefined);
            setShowPreviews(false);
            await webPushApi.saveSubscription(subscription.toJSON());
            setState('on');
        } catch {
            setError(true);
            setState(Notification.permission === 'denied' ? 'denied' : 'error');
        }
    }

    async function changePreviews(enabled: boolean) {
        setSavingPreview(true);
        setError(false);
        try {
            await setActivityPreviews(userId, enabled);
            setShowPreviews(enabled);
        } catch {
            setError(true);
        } finally {
            setSavingPreview(false);
        }
    }

    async function disable() {
        setError(false);
        setState('busy');
        try {
            const registration = await navigator.serviceWorker.getRegistration('/');
            const subscription = await registration?.pushManager.getSubscription();
            if (subscription) {
                try { await webPushApi.removeSubscription(subscription.endpoint); }
                finally { await subscription.unsubscribe(); }
            }
            await clearActivityPreviews().catch(() => undefined);
            setShowPreviews(false);
            setState('off');
        } catch {
            setError(true);
            setState('error');
        }
    }

    const active = state === 'on';
    return <AverioCard className="space-y-4">
        <div>
            <h3 className="font-semibold">{t('inbox.preferences.pushTitle')}</h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300" role="status">{t(`inbox.preferences.pushState.${state}`)}</p>
        </div>
        {state === 'install-required' && <p className="text-sm">{t('inbox.preferences.iosInstall')}</p>}
        {state === 'denied' && <p className="text-sm">{t('inbox.preferences.permissionDenied')}</p>}
        {active && <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 accent-emerald-500" checked={showPreviews}
                disabled={savingPreview} onChange={event => void changePreviews(event.target.checked)} />
            {t('inbox.preferences.activityPreviews')}
        </label>}
        {error && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{t('inbox.preferences.saveError')}</p>}
        {(state === 'off' || state === 'denied' || state === 'install-required' || state === 'error' || state === 'on')
            && <AverioButton variant={active ? undefined : 'primary'} disabled={savingPreview || (state !== 'off' && state !== 'on' && state !== 'error')} onClick={() => void (active ? disable() : enable())}>
                {active ? t('inbox.preferences.pushDisable') : t('inbox.preferences.pushEnable')}
            </AverioButton>}
    </AverioCard>;
}

