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
    const lastCommitted = useRef(value);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
        // A previous debounced commit can arrive after the next keystroke. It
        // must not replace the newer text still being edited in this input.
        if (value !== lastCommitted.current) {
            lastCommitted.current = value;
            latest.current = value;
            setDraft(value);
        }
    }, [value]);
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
    function commit() {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        if (latest.current !== lastCommitted.current) {
            lastCommitted.current = latest.current;
            onCommit(latest.current);
        }
    }
    return <AverioInput {...props} value={draft} onChange={event => {
        const next = event.target.value;
        latest.current = next;
        setDraft(next);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            timer.current = null;
            lastCommitted.current = next;
            onCommit(next);
        }, 500);
    }} onBlur={event => { commit(); props.onBlur?.(event); }} />;
}
