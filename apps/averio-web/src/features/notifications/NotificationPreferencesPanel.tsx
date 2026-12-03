import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { notificationKeys, notificationsApi, type NotificationPreferences } from './notificationsApi';
import { WebPushSettingsPanel } from './WebPushSettingsPanel';

export function NotificationPreferencesPanel({ userId }: { userId: string }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const query = useQuery({ queryKey: notificationKeys.preferences(userId), queryFn: ({ signal }) => notificationsApi.preferences(signal) });
    if (query.isPending) return <p role="status">{t('common.status.loading')}</p>;
    if (query.isError) return <p role="alert">{t('inbox.error')} <AverioButton onClick={() => void query.refetch()}>{t('common.actions.retry')}</AverioButton></p>;
    return <div className="space-y-4">
        <PreferencesForm key={JSON.stringify(query.data)} initial={query.data} onSaved={() => client.invalidateQueries({ queryKey: notificationKeys.preferences(userId) })} />
        <WebPushSettingsPanel />
    </div>;
}

function PreferencesForm({ initial, onSaved }: { initial: NotificationPreferences; onSaved: () => Promise<unknown> }) {
    const { t } = useTranslation();
    const [value, setValue] = useState(initial);
    const [saved, setSaved] = useState(false);
    const save = useMutation({ mutationFn: () => notificationsApi.savePreferences(value), onSuccess: async () => { await onSaved(); setSaved(true); } });
    const change = (key: keyof NotificationPreferences, checked: boolean) => { setValue(current => ({ ...current, [key]: checked })); setSaved(false); };
    const submit = (event: FormEvent) => { event.preventDefault(); if (!save.isPending) save.mutate(); };
    return <AverioCard className="space-y-4">
        <div className="flex items-center gap-2"><h3 className="font-semibold">{t('inbox.preferences.title')}</h3>
            <InfoPopover label={t('inbox.preferences.title')}>{t('inbox.preferences.help')}</InfoPopover></div>
        <form onSubmit={submit} className="space-y-4">
            <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-emerald-500" checked={value.emailEnabled} onChange={e => change('emailEnabled', e.target.checked)} />{t('inbox.preferences.emailEnabled')}</label>
            <div className="grid gap-2 border-l-2 border-emerald-500 pl-4">
                <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-emerald-500" disabled={!value.emailEnabled} checked={value.emailReimbursements} onChange={e => change('emailReimbursements', e.target.checked)} />{t('inbox.preferences.reimbursements')}</label>
                <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-emerald-500" disabled={!value.emailEnabled} checked={value.emailRecurring} onChange={e => change('emailRecurring', e.target.checked)} />{t('inbox.preferences.recurring')}</label>
            </div>
            <div className="border-t border-slate-200 pt-4 dark:border-slate-700">
                <h4 className="font-semibold">{t('inbox.preferences.pushCategoriesTitle')} <InfoPopover label={t('inbox.preferences.pushCategoriesTitle')}>{t('inbox.preferences.pushCategoriesHelp')}</InfoPopover></h4>
                <div className="mt-2 grid gap-2 border-l-2 border-emerald-500 pl-4">
                    <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-emerald-500" checked={value.pushReminders} onChange={e => change('pushReminders', e.target.checked)} />{t('inbox.preferences.pushReminders')}</label>
                    <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-emerald-500" checked={value.pushHouseholdActivity} onChange={e => change('pushHouseholdActivity', e.target.checked)} />{t('inbox.preferences.pushHouseholdActivity')}</label>
                </div>
            </div>
            <div className="flex items-center gap-3"><AverioButton type="submit" variant="primary" disabled={save.isPending || JSON.stringify(value) === JSON.stringify(initial)}>{t('common.actions.save')}</AverioButton>
                {saved && <span role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{t('inbox.preferences.saved')}</span>}
                {save.isError && <span role="alert" className="text-sm text-red-700 dark:text-red-300">{t('inbox.preferences.saveError')}</span>}</div>
        </form>
    </AverioCard>;
}

