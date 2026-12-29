import { useLayoutEffect, useRef, useState } from 'react';
import type { ReviewAction } from './receiptReview';

export type ReceiptView = 'attention' | 'suggested' | 'inspected' | 'all' | 'discounts';

export function jumpToReceiptSection(element: HTMLElement | null, block: ScrollLogicalPosition = 'start') {
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block, behavior: 'instant' });
}

export function useReceiptReviewNavigation(mobile: boolean) {
    const [mobileReceiptView, setMobileReceiptView] = useState<ReceiptView>('all');
    const [receiptSearch, setReceiptSearch] = useState('');
    const [checklistOpen, setChecklistOpen] = useState(false);
    const [target, setTarget] = useState<{ action: ReviewAction | 'account' | 'date' | 'prices' }>();
    const receiptDetailsHeading = useRef<HTMLHeadingElement>(null);
    const receiptItemsHeading = useRef<HTMLHeadingElement>(null);
    const receiptTotalHeading = useRef<HTMLHeadingElement>(null);
    const receiptTotalDetails = useRef<HTMLDetailsElement>(null);

    // Wait for the selected panel and its inputs to mount. CSS order and focus
    // restoration from a closing checklist must not undo the scroll.
    useLayoutEffect(() => {
        if (!target) return;
        const frame = requestAnimationFrame(() => {
            const form = receiptDetailsHeading.current?.closest('form');
            const find = (selector: string) => form?.querySelector<HTMLElement>(selector) ?? null;
            const panel = find('[data-discount-editor]');
            switch (target.action) {
                case 'account': return jumpToReceiptSection(find('[data-testid="receipt-account-select"]:enabled') ?? receiptDetailsHeading.current, 'center');
                case 'date': return jumpToReceiptSection(find('[data-localized-date]') ?? receiptDetailsHeading.current, 'center');
                case 'details': return jumpToReceiptSection(receiptDetailsHeading.current);
                case 'items': return jumpToReceiptSection(receiptItemsHeading.current);
                case 'apply': return jumpToReceiptSection(find('[data-apply-discounts]:enabled') ?? panel, 'center');
                case 'discounts': {
                    const missing = find('[data-selected-discount-target=""]');
                    const row = missing?.closest('details');
                    if (row) row.open = true;
                    return jumpToReceiptSection(missing ?? panel ?? find('[data-included]'), missing ? 'center' : 'start');
                }
                case 'prices': return jumpToReceiptSection(find('[data-total-gap]') ?? receiptTotalHeading.current, 'center');
                case 'consent': return jumpToReceiptSection(find('[name="receipt-review-confirmation"]'), 'center');
                case 'total': return jumpToReceiptSection(receiptTotalHeading.current);
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [target]);

    function go(action: NonNullable<typeof target>['action']) {
        setChecklistOpen(false);
        if (mobile && (action === 'discounts' || action === 'apply')) setMobileReceiptView('discounts');
        if (action === 'items') { setMobileReceiptView('all'); setReceiptSearch(''); }
        setTarget({ action });
    }
    function openReviewedTotal() {
        if (receiptTotalDetails.current) receiptTotalDetails.current.open = true;
        jumpToReceiptSection(receiptTotalDetails.current?.querySelector('input') ?? null, 'center');
    }
    return { go, openReviewedTotal, receiptDetailsHeading, receiptItemsHeading, receiptTotalHeading, receiptTotalDetails,
        receiptSearch, setReceiptSearch, mobileReceiptView, setMobileReceiptView, checklistOpen, setChecklistOpen };
}

export function reviewLabel(action: ReviewAction, account: boolean) {
    return {
        details: account ? 'receipts.guide.details' : 'receipts.ux.chooseAccount',
        discounts: 'receipts.guide.discounts', apply: 'receipts.guide.apply',
        items: 'receipts.guide.items', total: 'receipts.guide.prices', consent: 'receipts.guide.consent',
    }[action];
}
