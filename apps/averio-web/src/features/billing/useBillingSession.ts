import { useCallback, useLayoutEffect, useRef } from 'react';
import { getIdentityGeneration } from '../../shared/api/csrf';

/** Async billing results belong to the view and identity that started them. */
export function useBillingSession() {
    const mounted = useRef(true);
    const generation = useRef(getIdentityGeneration());
    useLayoutEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    return useCallback(() => mounted.current && generation.current === getIdentityGeneration(), []);
}
