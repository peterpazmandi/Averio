import { Link, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';
import { AverioSectionSelect } from '../../shared/components/ui/AverioSectionSelect';

import { profileSections, type ProfileSection } from './profileSections';
const icons = { personal: 'profile', password: 'lock', mfa: 'check', passkeys: 'lock', sessions: 'accounts', purchases: 'crown' } as const;

/** Personal account navigation, shared by profile settings and self-only purchases. */
export function ProfileNavigation({ active, onSelect }: {
    active: ProfileSection | 'purchases';
    onSelect?: (section: ProfileSection) => void;
}) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const items = [...profileSections, 'purchases'] as const;
    const label = (section: typeof active) => t(section === 'purchases' ? 'billing.purchases' : 'profile.nav.' + section);
    const select = (section: typeof active) => {
        if (section === 'purchases') void navigate({ to: '/purchases' });
        else if (onSelect) onSelect(section);
        else void navigate({ to: '/app/profile', hash: 'profile-' + section });
    };
    const classes = (selected: boolean) => `flex min-h-12 items-center gap-3 rounded-xl border-l-[3px] px-3 py-3 text-sm focus-visible:outline-2 focus-visible:outline-emerald-500 ${selected
        ? 'border-l-emerald-500 bg-emerald-100 font-bold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100'
        : 'border-l-transparent font-medium hover:bg-emerald-50 dark:hover:bg-emerald-900/30'}`;
    return <nav aria-label={t('profile.sections')}>
        <div className="lg:hidden"><AverioSectionSelect label={t('profile.sections')} value={active}
            items={items.map(section => ({ value: section, label: label(section), icon: icons[section] }))} onChange={select} /></div>
        <div className="hidden gap-2 lg:grid">{items.map(section => {
            const selected = section === active;
            const content = <><ConceptIcon name={icons[section]} /><span>{label(section)}</span></>;
            return section === 'purchases'
                ? <Link key={section} to="/purchases" aria-current={selected ? 'page' : undefined} className={classes(selected)}>{content}</Link>
                : <Link key={section} to="/app/profile" hash={'profile-' + section} aria-current={selected ? 'page' : undefined}
                    resetScroll={false} hashScrollIntoView={false} className={classes(selected)} onClick={event => {
                        if (!onSelect || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault(); onSelect(section);
                    }}>{content}</Link>;
        })}</div>
    </nav>;
}
