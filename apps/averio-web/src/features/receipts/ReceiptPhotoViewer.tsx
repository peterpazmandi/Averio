import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';

interface ReceiptPhotoViewerProps {
    src: string;
    comparison?: boolean;
    zoom: number;
    rotation: number;
    onZoom: (zoom: number) => void;
    onRotate: (rotation: number) => void;
    onError: () => void;
}

/** Rotation changes the scrollable bounds as well as the image itself. */
export function ReceiptPhotoViewer({ src, comparison = false, zoom, rotation, onZoom, onRotate, onError }: ReceiptPhotoViewerProps) {
    const { t } = useTranslation();
    const viewport = useRef<HTMLDivElement>(null);
    const drag = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
    const [dragging, setDragging] = useState(false);
    const [size, setSize] = useState({ width: 0, height: 0 });
    const [ratio, setRatio] = useState(1);
    const sideways = rotation % 180 !== 0;
    const width = size.width * zoom / 100;
    const height = width * (sideways ? 1 / ratio : ratio);
    const canPan = width > size.width || height > size.height;

    useLayoutEffect(() => {
        const element = viewport.current;
        if (!element) return;
        const measure = () => setSize(previous => {
            const next = { width: element.clientWidth, height: element.clientHeight };
            return previous.width === next.width && previous.height === next.height ? previous : next;
        });
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    return <>
        <div className="mb-3 flex flex-wrap items-center gap-2">
            <label className="flex min-h-11 flex-wrap items-center gap-2">
                <span>{t('receipts.zoom')}</span><output>{zoom}%</output>
                <input type="range" min="100" max="400" step="25" value={zoom}
                    aria-label={t('receipts.zoom')} onChange={event => onZoom(Number(event.target.value))} />
            </label>
            <InfoPopover label={t('receipts.zoom')}>{t('receipts.zoomHelp')}</InfoPopover>
            <AverioButton onClick={() => onRotate((rotation + 270) % 360)}>
                <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 4v6h6M3 10a9 9 0 1 1 2 9" strokeLinecap="round" strokeLinejoin="round" /></svg>
                {t('receipts.rotateLeft')}
            </AverioButton>
            <AverioButton onClick={() => onRotate((rotation + 90) % 360)}>
                <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0 -scale-x-100" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 4v6h6M3 10a9 9 0 1 1 2 9" strokeLinecap="round" strokeLinejoin="round" /></svg>
                {t('receipts.rotateRight')}
            </AverioButton>
        </div>
        <div ref={viewport} tabIndex={0} role="region" aria-label={t('receipts.imageAlt')}
            className={`${comparison ? 'max-h-[max(12rem,calc(100dvh-24rem))]' : 'max-h-[65dvh]'} overflow-auto rounded-xl bg-slate-100 outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary-500 dark:bg-slate-900 ${canPan ? dragging ? 'cursor-grabbing select-none' : 'cursor-grab' : ''}`}
            onPointerDown={event => {
                const element = event.currentTarget;
                const bounds = element.getBoundingClientRect();
                // Leave native touch scrolling and scrollbar interaction intact.
                if (!canPan || event.pointerType !== 'mouse' || event.button !== 0
                    || event.clientX - bounds.left >= element.clientWidth
                    || event.clientY - bounds.top >= element.clientHeight) return;
                event.preventDefault();
                element.focus({ preventScroll: true });
                drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
                element.setPointerCapture(event.pointerId);
                setDragging(true);
            }}
            onPointerMove={event => {
                const start = drag.current;
                if (!start || start.id !== event.pointerId) return;
                event.currentTarget.scrollLeft = start.left + start.x - event.clientX;
                event.currentTarget.scrollTop = start.top + start.y - event.clientY;
            }}
            onPointerUp={event => {
                drag.current = null;
                setDragging(false);
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={() => { drag.current = null; setDragging(false); }}
            onLostPointerCapture={() => { drag.current = null; setDragging(false); }}>
            <div className="relative" style={{ width, height }}>
                <img src={src} alt={t('receipts.imageAlt')} draggable={false}
                    className="absolute top-1/2 left-1/2 max-w-none select-none"
                    style={{ width: sideways ? height : width, height: sideways ? width : height, transform: `translate(-50%, -50%) rotate(${rotation}deg)` }}
                    onLoad={event => setRatio(event.currentTarget.naturalHeight / event.currentTarget.naturalWidth)}
                    onError={onError} />
            </div>
        </div>
    </>;
}
