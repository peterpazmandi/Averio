import { useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { AverioInput } from './AverioFormControls';
import { AverioButton } from './AverioButton';
import { dateInputPlaceholder, dateLocale, formatDateInput, parseDateInput } from '../../date/localizedDate';

type Props = Omit<ComponentProps<'input'>, 'type' | 'value' | 'onChange'> & {
    value: string;
    onChange: (value: string) => void;
    calendarLabel: string;
};

/** App-language date text, with ISO values at the form/API boundary. */
export function AverioDateInput({ value, onChange, calendarLabel, disabled, ...props }: Props) {
    const { i18n } = useTranslation();
    const language = i18n.resolvedLanguage ?? i18n.language;
    const picker = useRef<HTMLInputElement>(null);
    const [draft, setDraft] = useState<{ value: string; language: string; text: string } | null>(null);
    const [nativeFallback, setNativeFallback] = useState(false);
    const text = draft?.value === value && draft.language === language ? draft.text : formatDateInput(value, language);
    return <span className="relative block min-w-0">
        <AverioInput {...props} type="text" data-localized-date inputMode="text" disabled={disabled}
            className={'pr-14 ' + (props.className ?? '')}
            placeholder={dateInputPlaceholder(language)} value={text} lang={dateLocale(language)}
            aria-invalid={!!text && !parseDateInput(text, language) || props['aria-invalid']}
            onChange={event => {
                const next = parseDateInput(event.target.value, language) ?? '';
                setDraft({ value: next, language, text: event.target.value });
                onChange(next);
            }}
            onBlur={event => {
                if (value) setDraft(null);
                props.onBlur?.(event);
            }}
            // Invalid nonempty text cannot bypass native form validation.
            pattern={text && !parseDateInput(text, language) ? '(?!)' : undefined} />
        <input ref={picker} type="date" value={value} min={props.min} max={props.max} disabled={disabled}
            tabIndex={nativeFallback ? 0 : -1} aria-hidden={!nativeFallback} aria-label={calendarLabel}
            className={nativeFallback ? 'mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white p-2 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white' : 'sr-only'}
            onChange={event => { setDraft(null); onChange(event.target.value); setNativeFallback(false); }} />
        <AverioButton size="icon" className="absolute top-0 right-0" disabled={disabled} aria-label={calendarLabel}
            onClick={() => {
                try { picker.current?.showPicker(); }
                catch { setNativeFallback(true); }
            }}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 11h18" /></svg>
        </AverioButton>
    </span>;
}
