// Tab-scoped, best-effort recovery. Never persist images, credentials, lease
// tokens, or private review state. Server revision remains authoritative.
const prefix = 'averio:shared-receipt-emergency:v1:';
const maxAge = 15 * 60 * 1000;
const maxLength = 131072;

interface EmergencyCopy {
    scanVersion: string;
    baseVersion: string | null;
    payload: string;
    savedAt: number;
}

function validPayload(payload: string): boolean {
    if (payload.length > maxLength) return false;
    const value = JSON.parse(payload);
    return value?.schemaVersion === 1 && value.visibility === 'Household'
        && value.activityId === '' && ['accountId', 'merchant', 'note', 'occurredOn', 'receiptCurrency', 'reviewedTotal'].every(k => typeof value[k] === 'string')
        && Array.isArray(value.items) && value.items.length > 0 && value.items.length <= 100
        && value.items.every((item: Record<string, unknown>) => item && ['key', 'description', 'categoryId', 'amount'].every(k => typeof item[k] === 'string') && item.personalAmount == null)
        && Array.isArray(value.selectedLabelIds) && value.selectedLabelIds.every((id: unknown) => typeof id === 'string')
        && ['checkedItems', 'discountTargets', 'discountEligibleItems'].every(k => value[k] && typeof value[k] === 'object' && !Array.isArray(value[k]));
}

function read(key: string): EmergencyCopy | null {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    try {
        const copy = JSON.parse(raw) as EmergencyCopy;
        const age = Date.now() - copy.savedAt;
        if (typeof copy.scanVersion === 'string' && (copy.baseVersion === null || typeof copy.baseVersion === 'string')
            && Number.isFinite(age) && age >= 0 && age < maxAge && typeof copy.payload === 'string' && validPayload(copy.payload)) return copy;
    } catch { /* Corrupt data is not recoverable. */ }
    sessionStorage.removeItem(key);
    return null;
}

function prune() {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const key = sessionStorage.key(i);
        if (key?.startsWith(prefix)) read(key);
    }
}

export function readReceiptEmergencyCopy(key: string): EmergencyCopy | null {
    try { prune(); return read(prefix + key); } catch { return null; }
}

export function writeReceiptEmergencyCopy(key: string, scanVersion: string, baseVersion: string | null, payload: string): void {
    try {
        if (!validPayload(payload)) return;
        sessionStorage.setItem(prefix + key, JSON.stringify({ scanVersion, baseVersion, payload, savedAt: Date.now() }));
    } catch { /* Disabled storage/quota must not break review. */ }
}

export function removeReceiptEmergencyCopy(key: string): void {
    try { sessionStorage.removeItem(prefix + key); } catch { /* Best effort. */ }
}

export function clearReceiptEmergencyCopies(): void {
    try {
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
            const key = sessionStorage.key(i);
            if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
        }
    } catch { /* Best effort. */ }
}
