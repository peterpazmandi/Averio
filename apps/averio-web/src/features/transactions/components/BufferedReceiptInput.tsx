import { useEffect, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { AverioInput } from '../../../shared/components/ui/AverioFormControls';

/** Keep typing local to the active editor instead of rebuilding a long receipt on every key. */
export function BufferedReceiptInput({ value, onCommit, ...props }: Omit<ComponentProps<typeof AverioInput>, 'value' | 'onChange'> & {
    value: string;
    onCommit: (value: string) => void;
}) {
    const [draft, setDraft] = useState(value);
    const latest = useRef(value);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
        if (value !== latest.current) {
            latest.current = value;
            setDraft(value);
        }
    }, [value]);
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
    function commit() {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        if (latest.current !== value) onCommit(latest.current);
    }
    return <AverioInput {...props} value={draft} onChange={event => {
        const next = event.target.value;
        latest.current = next;
        setDraft(next);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => { timer.current = null; onCommit(next); }, 500);
    }} onBlur={event => { commit(); props.onBlur?.(event); }} />;
}
