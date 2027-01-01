import { preparePhoto } from './receiptPhoto';
import { ReceiptPhotoViewer } from './ReceiptPhotoViewer';
import { ReceiptProgress } from './ReceiptProgress';
import { receiptInboxRows, receiptPageSize } from './receiptInbox';
import { AverioSelect } from '../../shared/components/ui/AverioFormControls';
import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ReceiptScanResult, RememberReceiptCategoryRequest } from '../../shared/api/generated';
import { API_BASE_URL } from '../../shared/api/apiConfiguration';
import { AverioButton } from '../../shared/components/ui/AverioButton';
import { AverioCard } from '../../shared/components/ui/AverioCard';
import { AverioDialog } from '../../shared/components/ui/AverioDialog';
import { InfoPopover } from '../../shared/components/ui/InfoPopover';
import { ConceptIcon } from '../../shared/components/concept/ConceptIcon';
import { TransactionEditor } from '../transactions/components/TransactionEditor';
import { createTransaction } from '../transactions/api/transactionApi';
import type { TransactionInputDto } from '../transactions/api/transactionApi';
import { createReceiptObserver, receiptLog, receiptRequest } from './receiptDiagnostics';
import { receiptKeys, receiptQueries, receiptsApi } from './receiptQueries';
import { receiptReviewApi } from './receiptReviewApi';
import type { SavedReceiptReview } from './receiptReviewApi';
import { ReceiptReviewWatcher } from './ReceiptReviewWatcher';
import { ApiError } from '../../shared/api/ApiError';
import { ReceiptReviewOverview } from './ReceiptReviewOverview';

const pending = new Set(['Uploading', 'Queued', 'Processing']);

export function ReceiptsPage({ userId, householdId }: { userId: string; householdId: string }) {
    const { t, i18n } = useTranslation();
    const cache = useQueryClient();
    const input = useRef<HTMLInputElement>(null);
    const camera = useRef<HTMLInputElement>(null);
    const [selection, setSelection] = useState<{ file: File; operationId: string } | null>(null);
    const [adjustments, setAdjustments] = useState({ turns: 0, trim: true, brighten: true, original: false });
    const [preview, setPreview] = useState<{ file: File; info?: Awaited<ReturnType<typeof preparePhoto>>['info'] } | null>(null);
    useEffect(() => {
        if (!selection || adjustments.original) return;
        let active = true;
        preparePhoto(selection.file, adjustments.turns, adjustments.trim, adjustments.brighten)
            .then(result => { if (active) setPreview(result); })
            .catch(() => { if (active) setPreview({ file: selection.file }); });
        return () => { active = false; };
    }, [selection, adjustments]);
    function changePhoto(next: typeof adjustments) {
        setPreview(next.original && selection ? { file: selection.file } : null);
        setAdjustments(next);
    }
    const [fileError, setFileError] = useState('');
    const [notice, setNotice] = useState('');
    const [reviewLoadError, setReviewLoadError] = useState('');
    const [captureOpen, setCaptureOpen] = useState(false);
    const [history, setHistory] = useState(false);
    const [status, setStatus] = useState('');
    const [page, setPage] = useState(0);
    const [recentId, setRecentId] = useState<string | null>(null);
    const [review, setReview] = useState<ReceiptScanResult | null>(null);
    const [savedReview, setSavedReview] = useState<SavedReceiptReview | undefined>();
    const [reviewRevision, setReviewRevision] = useState<string | null>(null);
    const [reviewToken, setReviewToken] = useState<string | null>(null);
    const [watch, setWatch] = useState<{ scan: ReceiptScanResult; token: string } | null>(null);
    const [leaseLost, setLeaseLost] = useState(false);
    const [renewFailed, setRenewFailed] = useState(false);
    const activeScanId = review?.sharedForReview && reviewToken ? review.id : '';
    const presenceKey = receiptKeys.presence(userId, householdId, activeScanId, reviewToken ?? '');
    const presence = useQuery({
        queryKey: presenceKey,
        enabled: !!activeScanId && !!reviewToken && !leaseLost,
        queryFn: ({ signal }) => receiptReviewApi.presence(householdId, activeScanId, reviewToken!, signal),
        retry: false, refetchInterval: query => query.state.status === 'error' ? 3_000 : 15_000,
    });
    const terminalPresenceError = presence.error instanceof ApiError && [401, 403, 404, 409].includes(presence.error.status);
    const lostEditingAccess = !!activeScanId && (leaseLost || terminalPresenceError || presence.data?.canEdit === false);
    const reconnecting = !!activeScanId && !lostEditingAccess && (renewFailed || presence.isError);
    useEffect(() => {
        if (!activeScanId || !reviewToken || lostEditingAccess) return;
        let disposed = false;
        let renewing = false;
        const timer = window.setInterval(() => {
            if (renewing) return;
            renewing = true;
            void receiptReviewApi.changePresence(householdId, activeScanId, reviewToken, 'renew').then(next => {
                if (disposed) return;
                cache.setQueryData(receiptKeys.presence(userId, householdId, activeScanId, reviewToken), next);
                if (!next.canEdit) setLeaseLost(true);
                setRenewFailed(false);
            }).catch(error => {
                if (disposed) return;
                if (error instanceof ApiError && [401, 403, 404, 409].includes(error.status)) setLeaseLost(true);
                else setRenewFailed(true);
            }).finally(() => { renewing = false; });
        }, reconnecting ? 3_000 : 30_000);
        // Normal dialog dismissal releases explicitly after flushing autosave.
        // On a crash, navigation or suspended tab the server lease expires.
        return () => { disposed = true; window.clearInterval(timer); };
    }, [activeScanId, reviewToken, lostEditingAccess, reconnecting, householdId, userId, cache]);
    const [loadingReviewId, setLoadingReviewId] = useState<string | null>(null);
    const [manual, setManual] = useState<ReceiptScanResult | null>(null);
    const [matching, setMatching] = useState<string | null>(null);
    const [photo, setPhoto] = useState<ReceiptScanResult | null>(null);
    const [discard, setDiscard] = useState<ReceiptScanResult | null>(null);
    const [sharing, setSharing] = useState<ReceiptScanResult | null>(null);
    const [observeScans] = useState(() => createReceiptObserver());
    const observedQuotaStates = useRef(new Map<string, string>());
    const capabilities = useQuery(receiptQueries.capabilities(userId, householdId));
    const inbox = useInfiniteQuery({
        queryKey: [...receiptKeys.all(userId, householdId), 'inbox'],
        initialPageParam: 0,
        queryFn: ({ pageParam, signal }) => receiptRequest('inbox.poll', { skip: pageParam }, () => receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansGet({ householdId, skip: pageParam }, { signal }), true),
        getNextPageParam: (last, pages) => last.length === 50 && pages.length * 50 <= 10000 ? pages.length * 50 : undefined,
        refetchInterval: query => query.state.data?.pages.some(page => page.some(scan => pending.has(scan.status))) ? 3000 : false,
    });
    const refresh = () => cache.invalidateQueries({ queryKey: receiptKeys.all(userId, householdId) });
    const upload = useMutation({
        mutationFn: async (value: { file: File; operationId: string }) => {
            const result = await receiptRequest('upload', { operationId: value.operationId, bytes: value.file.size }, () => receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansPost({ householdId, ...value }));
            receiptLog('upload.accepted', { operationId: value.operationId, scanId: result.id, status: result.status });
            return result;
        },
        onSuccess: async result => {
            setRecentId(result.id);
            setHistory(false); setStatus(''); setPage(0);
            if (input.current) input.current.value = '';
            if (camera.current) camera.current.value = '';
            setNotice(result.failureCode === 'upload_interrupted' ? '' : t('receipts.uploaded'));
            await refresh();
        },
        // A lost response may still represent an accepted upload. Refresh the
        // private inbox and retain the same operation ID for a deliberate retry.
        onError: refresh,
    });
    const remove = useMutation({
        mutationFn: (scan: ReceiptScanResult) => receiptRequest(scan.status === 'Posted' ? 'photo.delete' : 'scan.discard', { scanId: scan.id }, () => scan.status === 'Posted'
            ? receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdImageDelete({ householdId, id: scan.id, expectedVersion: scan.version })
            : receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdDelete({ householdId, id: scan.id, expectedVersion: scan.version })),
        onSuccess: async (_, scan) => { if (scan.id === recentId) { setRecentId(null); setSelection(null); } setDiscard(null); await refresh(); },
        onError: refresh,
    });
    const updateSharing = useMutation({
        mutationFn: (scan: ReceiptScanResult) => receiptReviewApi.setSharing(householdId, scan.id, scan.version, !scan.sharedForReview),
        onSuccess: async result => { setSharing(null); setNotice(t(result.sharedForReview ? 'receipts.reviewShared' : 'receipts.reviewPrivate')); await refresh(); },
        onError: refresh,
    });
    const post = useMutation({
        mutationFn: ({ scan, request, currency, reviewedTotal, rememberCategoryRules, editorToken, expectedReviewVersion }: {
            scan: ReceiptScanResult; request: TransactionInputDto; currency: string; reviewedTotal: string;
            rememberCategoryRules: RememberReceiptCategoryRequest[]; editorToken: string | null; expectedReviewVersion: string | null;
        }) =>
            receiptRequest('scan.confirm', { scanId: scan.id }, () => receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdTransactionPost({ householdId, id: scan.id,
                xReceiptEditor: editorToken || undefined, xReceiptReviewVersion: expectedReviewVersion || undefined,
                postReceiptRequest: { expectedVersion: scan.version, currency, reviewedTotal, transaction: request, rememberCategoryRules } })),
        onSuccess: async () => {
            setReview(null); setReviewToken(null); setRecentId(null); setSelection(null); setNotice(t('receipts.overview.saved'));
            // Match ordinary posting invalidation, including account balances,
            // wallet history, activity totals, statistics and the dashboard.
            await Promise.all([
                refresh(),
                ...['transactions', 'accounts', 'dashboard', 'statistics', 'personal-money', 'activities']
                    .map(key => cache.invalidateQueries({ predicate: query => query.queryKey[0] === key && query.queryKey.includes(userId) && query.queryKey.includes(householdId) })),
            ]);
        },
    });
    const manualSave = useMutation({
        mutationFn: (request: TransactionInputDto) => receiptRequest('scan.manual_entry', { scanId: manual?.id }, () => createTransaction(householdId, request)),
        onSuccess: async () => {
            setManual(null); setNotice(t('receipts.posted'));
            await Promise.all(['transactions', 'accounts', 'dashboard', 'statistics', 'personal-money', 'activities']
                .map(key => cache.invalidateQueries({ predicate: query => query.queryKey[0] === key && query.queryKey.includes(userId) && query.queryKey.includes(householdId) })));
        },
    });
    useEffect(() => {
        observeScans(inbox.data?.pages.flat() ?? []);
    }, [inbox.data, inbox.dataUpdatedAt, observeScans]);
    useEffect(() => {
        const rows = inbox.data?.pages.flat() ?? [];
        const previous = observedQuotaStates.current;
        const readyChanged = rows.some(scan => (scan.status === 'Ready' || previous.get(scan.id) === 'Ready')
            && previous.get(scan.id) !== scan.status);
        const completed = rows.some(scan => !pending.has(scan.status)
            && previous.get(scan.id) !== scan.status);
        observedQuotaStates.current = new Map(rows.map(scan => [scan.id, scan.status]));
        if (completed) void cache.invalidateQueries({ queryKey: receiptQueries.capabilities(userId, householdId).queryKey });
        const countKey = receiptQueries.reviewCount(userId, householdId).queryKey;
        if (inbox.data && !inbox.hasNextPage) {
            // All visible pages are loaded: keep the menu in sync with this inbox
            // even if an older API does not expose the dedicated count endpoint.
            const unique = new Map(rows.map(scan => [scan.id, scan]));
            cache.setQueryData(countKey, [...unique.values()].filter(scan => scan.status === 'Ready').length);
        } else if (readyChanged) void cache.invalidateQueries({ queryKey: countKey });
    }, [inbox.data, inbox.hasNextPage, cache, userId, householdId]);
    useEffect(() => {
        receiptLog('inbox.mounted');
        return () => receiptLog('inbox.unmounted');
    }, []);
    const quota = capabilities.data;
    const exhausted = quota?.monthlyLimit != null && quota.monthlyUsed !== undefined && quota.monthlyUsed >= quota.monthlyLimit;
    // An ambiguous upload response must remain retryable with its original operation ID.
    const canStartUpload = capabilities.isSuccess && quota?.enabled && !exhausted;
    const canRetryUpload = selection !== null && upload.isError;
    const canSubmitUpload = canStartUpload || canRetryUpload;
    const scans = inbox.data?.pages.flat() ?? [];
    const recent = recentId ? scans.find(scan => scan.id === recentId) ?? (upload.data?.id === recentId ? upload.data : null) : null;
    const accepted = selection && upload.data?.id === recentId ? recent : null;
    // Clear only the accepted selection when polling completes it. React rerenders
    // before committing, so the completed preview never flashes in capture.
    if (accepted?.status === 'Ready') setSelection(null);
    const scanStatus = accepted?.status ?? (upload.isPending ? 'Uploading' : null);
    const scanBusy = upload.isPending || (scanStatus !== null && pending.has(scanStatus));
    const attentionRows = receiptInboxRows(scans, false);
    const historyRows = receiptInboxRows(scans, true);
    const filteredRows = receiptInboxRows(scans, history, status);
    const currentPage = Math.min(page, Math.max(0, Math.ceil(filteredRows.length / receiptPageSize) - 1));
    const orderedScans = filteredRows.slice(currentPage * receiptPageSize, (currentPage + 1) * receiptPageSize);
    function choose(file?: File) {
        if (!file) return;
        setCaptureOpen(true);
        setRecentId(null);
        upload.reset(); setFileError(''); setNotice('');
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size === 0 || file.size > (capabilities.data?.maxUploadBytes ?? 10485760)) {
            receiptLog('photo.rejected', { bytes: file.size }, 'warn');
            setSelection(null); setFileError(t('receipts.fileInvalid')); return;
        }
        const operationId = crypto.randomUUID();
        receiptLog('photo.selected', { operationId, bytes: file.size });
        changePhoto({ turns: 0, trim: true, brighten: true, original: false });
        setSelection({ file, operationId });
    }
    async function openReview(scan: ReceiptScanResult, existingToken?: string) {
        setLoadingReviewId(scan.id);
        setReviewLoadError('');
        let token: string | null = null;
        let acquired = false;
        try {
            // Revalidate even a private list entry before opening; sharing can
            // have changed on a different device.
            scan = await receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdGet({ householdId, id: scan.id });
            if (scan.status !== 'Ready' || !scan.draft) throw new Error('Review unavailable');
            if (scan.sharedForReview) {
                token = existingToken ?? crypto.randomUUID();
                const current = await receiptReviewApi.changePresence(householdId, scan.id, token, 'acquire');
                if (!current.canEdit) {
                    setWatch({ scan, token });
                    return;
                }
                acquired = true;
                cache.setQueryData(receiptKeys.presence(userId, householdId, scan.id, token), current);
                // The list row may predate a sharing or lifecycle change.
                scan = await receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdGet({ householdId, id: scan.id });
                if (!scan.sharedForReview || scan.status !== 'Ready' || !scan.draft) throw new Error('Review unavailable');
            }
            const state = await receiptReviewApi.get(householdId, scan.id);
            receiptLog('review.loaded', { scanId: scan.id, status: (scan.sharedForReview ? 'shared' : 'private') + (state.data ? '.saved' : '.initial') });
            setSavedReview(state.data ?? undefined);
            setReviewRevision(state.version);
            setReviewToken(token); setLeaseLost(false); setRenewFailed(false); setWatch(null);
            post.reset(); setReview(scan);
        } catch {
            if (acquired && token) void receiptReviewApi.changePresence(householdId, scan.id, token, 'release').catch(() => undefined);
            setSavedReview(undefined); setReviewRevision(null); setReviewLoadError(t('receipts.autoSave.loadFailed'));
            void refresh();
        }
        finally { setLoadingReviewId(null); }
    }

    async function handOverReview() {
        if (!review || !reviewToken) return;
        const result = await receiptReviewApi.changePresence(householdId, review.id, reviewToken, 'handover');
        if (result.canEdit) throw new Error(t('receipts.reviewLease.requestFailed'));
        setReview(null); setReviewToken(null); setLeaseLost(false); setRenewFailed(false);
        void refresh();
    }

    function closeReview() {
        const scan = review;
        const token = reviewToken;
        setReview(null); setReviewToken(null); setLeaseLost(false); setRenewFailed(false);
        if (scan?.sharedForReview && token) {
            void receiptReviewApi.changePresence(householdId, scan.id, token, 'release').catch(() => {
                // A stale release must never remove another reviewer's lease.
                // Network failure is recovered by the server's 90-second expiry.
                if (!lostEditingAccess) setNotice(t('receipts.reviewLease.releaseFailed'));
            });
        }
        void refresh();
    }
    return <section className="grid gap-4" aria-labelledby="receipts-title">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 id="receipts-title" className="text-xl font-bold">{t('receipts.title')}</h2><p className="mt-1 text-sm">{t('receipts.privateHelp')}</p></div>
            <div className="flex flex-wrap gap-2"><AverioButton disabled={inbox.isFetching} onClick={() => void refresh()}>{t('receipts.refresh')}</AverioButton><AverioButton variant="primary" disabled={scanBusy} aria-expanded={captureOpen} aria-controls="receipt-upload-panel" onClick={() => setCaptureOpen(value => !value)}>{t(selection ? 'receipts.overview.continueScan' : 'receipts.capture')}</AverioButton></div>
        </header>
        <div id="receipt-upload-panel" hidden={!captureOpen}>
        <AverioCard className="grid gap-4">
            <div className="flex items-center gap-2">
                <h3 className="font-bold">{t('receipts.capture')}</h3>
                <InfoPopover label={t('receipts.capture')}>{t('receipts.photoHelp')}</InfoPopover>
            </div>

            {quota && quota.resetsAt && <div className="grid gap-1 text-sm" role="status">
                <div className="flex items-center gap-1">
                    <p className="font-semibold">{t(quota.monthlyLimit === null ? 'receipts.quotaUnlimited' : 'receipts.quota', { used: quota.monthlyUsed, limit: quota.monthlyLimit })}</p>
                    <InfoPopover label={t(quota.monthlyLimit === null ? 'receipts.quotaUnlimited' : 'receipts.quota', { used: quota.monthlyUsed, limit: quota.monthlyLimit })}>{t(quota.monthlyLimit === null ? 'receipts.quotaUnlimitedHelp' : 'receipts.quotaHelp')}</InfoPopover>
                </div>
                <p>{t('receipts.quotaReset', { date: new Date(quota.resetsAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language) })}</p>
                {exhausted && <p className="text-amber-900 dark:text-amber-200">{t('receipts.quotaExhausted')}</p>}
                {quota.enabled && quota.monthlyLimit !== null && <Link to="/app/premium" className="inline-flex min-h-11 items-center gap-2 font-semibold text-emerald-700 underline dark:text-emerald-300"><ConceptIcon name="crown" />{t('billing.unlimited')}</Link>}
            </div>}
            {quota && <p className="text-xs text-slate-600 dark:text-slate-300">{t((quota.postedImageRetentionDays ?? 0) > 0 ? 'receipts.retentionHelp' : 'receipts.temporaryHelp', { days: quota.postedImageRetentionDays })}</p>}
            {capabilities.isPending && <p role="status">{t('common.status.loading')}</p>}
            {capabilities.isError && <p role="alert">{capabilities.error.message} <AverioButton onClick={() => void capabilities.refetch()}>{t('receipts.retry')}</AverioButton></p>}
            {capabilities.isSuccess && !capabilities.data.enabled && <p role="status">{t('receipts.disabled')}</p>}
                <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label={t('receipts.chooseFile')}
                    disabled={!canStartUpload || scanBusy} onChange={event => choose(event.target.files?.[0])} />
            <input ref={camera} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden aria-label={t('receipts.takePhoto')}
                disabled={!canStartUpload || scanBusy} onChange={event => choose(event.target.files?.[0])} />
            <div className="grid gap-2 sm:grid-cols-2">
                <AverioButton variant={selection ? 'secondary' : 'primary'} disabled={!canStartUpload || scanBusy} onClick={() => camera.current?.click()}>{t('receipts.takePhoto')}</AverioButton>
                <AverioButton disabled={!canStartUpload || scanBusy} onClick={() => input.current?.click()}>{t('receipts.chooseFile')}</AverioButton>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">{t('receipts.formats')}</p>
            {selection && <div className="grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 dark:border-emerald-900 dark:bg-emerald-950/20">
                {scanStatus && <ReceiptProgress status={scanStatus} />}
                {preview ? <SelectedReceipt file={preview.file} status={scanStatus} /> : <p role="status">{t('receipts.preparing')}</p>}
                {!accepted && !upload.isError && !scanBusy && <>
                    {preview && !adjustments.original && (!preview.info || preview.info.warning) &&
                        <p role="status" className="text-sm text-amber-900 dark:text-amber-200">{t('receipts.photoWarning')}</p>}
                    <div className="flex flex-wrap gap-2">
                        {!adjustments.original && preview?.info && <>
                            <AverioButton onClick={() => changePhoto({ ...adjustments, turns: (adjustments.turns+1)%4 })}>{t('receipts.turnPhoto')}</AverioButton>
                            {preview.info.crop && <AverioButton aria-pressed={adjustments.trim} onClick={() => changePhoto({ ...adjustments, trim: !adjustments.trim })}>{t(adjustments.trim ? 'receipts.fullFrame' : 'receipts.trimPhoto')}</AverioButton>}
                            {preview.info.enhance && <AverioButton aria-pressed={adjustments.brighten} onClick={() => changePhoto({ ...adjustments, brighten: !adjustments.brighten })}>{t(adjustments.brighten ? 'receipts.naturalLight' : 'receipts.lightPhoto')}</AverioButton>}
                        </>}
                        <AverioButton onClick={() => changePhoto({ ...adjustments, original: !adjustments.original })}>{t(adjustments.original ? 'receipts.adjustPhoto' : 'receipts.originalPhoto')}</AverioButton>
                        <AverioButton onClick={() => { if (camera.current) { camera.current.value = ''; camera.current.click(); } }}>{t('receipts.retake')}</AverioButton>
                    </div>
                    <p className="text-xs">{t('receipts.uploadPreview')}</p>
                </>}
                <div className="flex flex-wrap gap-2">
                    {!accepted && <AverioButton variant="primary" disabled={!preview || !canSubmitUpload || scanBusy}
                        onClick={() => preview && upload.mutate({ ...selection, file: preview.file })}>{t(upload.isPending ? 'receipts.uploading' : upload.isError ? 'receipts.retryUpload' : 'receipts.upload')}</AverioButton>}
                    <AverioButton disabled={scanBusy} onClick={() => { setRecentId(null); setSelection(null); upload.reset(); if (input.current) input.current.value = ''; if (camera.current) camera.current.value = ''; }}>{t('receipts.removePhoto')}</AverioButton>
                </div>
            </div>}
            {fileError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{fileError}</p>}
            {upload.isError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{upload.error.message} {t('receipts.uploadRecovery')}</p>}
        </AverioCard>
        </div>
        {quota && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300"><span>{t(quota.monthlyLimit === null ? 'receipts.quotaUnlimited' : 'receipts.quota', { used: quota.monthlyUsed, limit: quota.monthlyLimit })}</span>{exhausted && !captureOpen && <span role="status">{t('receipts.quotaExhausted')}</span>}{capabilities.isSuccess && !quota.enabled && !captureOpen && <span role="status">{t('receipts.disabled')}</span>}</div>}
        {!captureOpen && capabilities.isError && <p role="alert">{capabilities.error.message} <AverioButton onClick={() => void capabilities.refetch()}>{t('receipts.retry')}</AverioButton></p>}
        {!recent && notice && <p role="status" className="text-sm text-emerald-800 dark:text-emerald-200">{notice}</p>}
        {reviewLoadError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{reviewLoadError}</p>}
        {inbox.isPending && <p role="status">{t('common.status.loading')}</p>}
        {inbox.isError && <p role="alert">{inbox.error.message} <AverioButton onClick={() => void inbox.refetch()}>{t('receipts.retry')}</AverioButton></p>}
        <AverioCard className="p-0!">
            <div className="grid gap-3 border-b border-slate-200 p-4 dark:border-slate-700">
                <div className="flex flex-wrap gap-2" role="group" aria-label={t('receipts.overview.views')}>
                    {[false, true].map(value => <AverioButton key={String(value)} aria-pressed={history === value}
                        variant={history === value ? 'primary' : 'secondary'}
                        onClick={() => { setHistory(value); setStatus(''); setPage(0); }}>
                        {t(value ? 'receipts.overview.history' : 'receipts.overview.attention')} <span aria-hidden="true">({value ? historyRows.length : attentionRows.length}{inbox.hasNextPage ? '+' : ''})</span>
                    </AverioButton>)}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="max-w-xl text-sm text-slate-600 dark:text-slate-300">{t(history ? 'receipts.overview.historyHelp' : 'receipts.overview.attentionHelp')}</p>
                    <label className="grid gap-1 text-xs font-semibold">{t('receipts.overview.filter')}
                        <AverioSelect aria-label={t('receipts.overview.filter')} value={status} onChange={event => { setStatus(event.target.value); setPage(0); }}>
                            <option value="">{t('receipts.overview.allStatuses')}</option>
                            {(history ? ['Posted', 'Discarded', 'Expired'] : ['Ready', 'Queued', 'Processing', 'Failed', 'Uploading']).map(value => <option key={value} value={value}>{t('receipts.status.' + value)}</option>)}
                        </AverioSelect>
                    </label>
                </div>
            </div>
            {orderedScans.some(scan => pending.has(scan.status)) && <p className="px-4 pt-3 text-xs text-slate-600 dark:text-slate-300">{t('receipts.overview.processing')}</p>}
            {inbox.isSuccess && orderedScans.length === 0 && <div className="grid justify-items-center gap-2 p-8 text-center">
                <svg aria-hidden="true" viewBox="0 0 80 80" className="size-16 text-emerald-500" fill="none" stroke="currentColor" strokeWidth="3"><path d="M20 8h40v64l-10-6-10 6-10-6-10 6V8Z"/><path d="M29 25h22M29 38h22M29 51h12"/></svg>
                <h3 className="font-semibold">{t(inbox.hasNextPage ? 'receipts.overview.noneLoaded' : history ? 'receipts.overview.noHistory' : 'receipts.overview.clear')}</h3>
                <p className="max-w-md text-sm text-slate-600 dark:text-slate-300">{t(inbox.hasNextPage ? 'receipts.overview.olderHelp' : 'receipts.overview.emptyHelp')}</p>
                {!status && !history && <AverioButton variant="primary" onClick={() => setCaptureOpen(true)}>{t('receipts.capture')}</AverioButton>}
                {status && <AverioButton onClick={() => { setStatus(''); setPage(0); }}>{t('receipts.overview.resetFilter')}</AverioButton>}
            </div>}
        <ul className="divide-y divide-slate-200 dark:divide-slate-700" aria-label={t('receipts.title')}>
            {orderedScans.map(scan => <li key={scan.id} className="grid gap-2 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-5 sm:[&>p]:col-start-1 sm:[&>div]:col-start-1">
                <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-words font-bold">{scan.draft?.merchant || t('receipts.receipt')}</h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{new Date(scan.createdAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language)}</p></div>
                    <span className={'rounded-full px-3 py-1 text-xs font-semibold ' + (scan.status === 'Ready' ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200')}>{t('receipts.status.' + scan.status, { defaultValue: t('receipts.status.Unknown') })}</span></div>
                {!history && scan.possibleDuplicate && <p role="status" className="text-sm text-amber-900 dark:text-amber-200">{t('receipts.duplicate')} <AverioButton onClick={() => setMatching(scan.id)}>{t('receipts.viewMatch')}</AverioButton></p>}
                {scan.status === 'Ready' && scan.draft && <p className="text-lg font-bold">{scan.draft.total ?? '-'} {scan.draft.currency}</p>}
                {['Queued', 'Processing'].includes(scan.status) && inbox.dataUpdatedAt - Date.parse(scan.createdAt) >= 120000 && <p className="text-xs text-amber-800 dark:text-amber-200">{t('receipts.overview.delayed')}</p>}
                {scan.status === 'Ready' && <p className="text-sm">{t('receipts.expires', { date: new Date(scan.expiresAt).toLocaleDateString(i18n.resolvedLanguage ?? i18n.language) })}</p>}
                {scan.status === 'Ready' && <p className={scan.sharedForReview ? 'text-xs font-semibold text-emerald-700 dark:text-emerald-300' : 'text-xs text-slate-600 dark:text-slate-300'}>
                    {t(scan.sharedForReview ? 'receipts.reviewShared' : 'receipts.reviewPrivate')}
                </p>}
                {scan.status === 'Ready' && scan.draft?.warnings.includes('verification_incomplete') &&
                    <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950 dark:bg-amber-950/50 dark:text-amber-100">{t('receipts.warnings.verification_incomplete')}</p>}
                {scan.status === 'Ready' && scan.draft && <ReceiptReviewOverview userId={userId} householdId={householdId} scan={scan} />}
                {scan.status === 'Failed' && <div className="grid gap-2">
                    <p className="text-sm">{t(scan.failureCode === 'upload_interrupted' ? 'receipts.uploadInterrupted'
                        : ['provider_unavailable', 'attempts_exhausted', 'timeout', 'processing_failed'].includes(scan.failureCode ?? '') ? 'receipts.providerFailed' : 'receipts.failedHelp')}</p>
                    <p className="text-xs">{t('receipts.newScanCharge')}</p>
                    <div className="flex flex-wrap gap-2">
                        <AverioButton disabled={!canStartUpload || scanBusy} onClick={() => input.current?.click()}>{t('receipts.anotherPhoto')}</AverioButton>
                        <AverioButton onClick={() => { manualSave.reset(); setManual(scan); }}>{t('receipts.enterManually')}</AverioButton>
                    </div>
                </div>}
                {scan.status === 'Uploading' && <p className="text-sm">{t('receipts.uploadRecovery')}</p>}
                <details className="sm:col-start-2 sm:row-start-1 sm:row-span-4 sm:self-center" open={history ? undefined : true}><summary hidden={!history} className="min-h-11 cursor-pointer py-2 text-sm font-semibold">{t('receipts.overview.details')}</summary>
                <div className="flex flex-wrap gap-2">
                    {scan.status === 'Ready' && scan.draft && <AverioButton variant="primary" disabled={loadingReviewId !== null} onClick={() => void openReview(scan)}>{t('receipts.review')}</AverioButton>}
                    {(scan.status === 'Ready' || scan.status === 'Posted' && scan.sharedForReview) && scan.canManage !== false && <AverioButton onClick={() => { updateSharing.reset(); setSharing(scan); }}>{t(scan.sharedForReview ? 'receipts.stopSharing' : 'receipts.shareReview')}</AverioButton>}
                    {scan.status === 'Posted' && scan.imageAvailable && <>
                        <AverioButton onClick={() => setPhoto(scan)}>{t('receipts.viewPhoto')}</AverioButton>
                        {scan.canManage !== false && <AverioButton disabled={remove.isPending} onClick={() => { remove.reset(); setDiscard(scan); }}>{t('receipts.deletePhoto')}</AverioButton>}
                    </>}
                    {scan.status === 'Posted' && scan.postedTransactionId && <Link to="/app/transactions" search={{ transaction: scan.postedTransactionId }} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-emerald-700 focus-visible:outline-2 dark:text-emerald-300"><ConceptIcon name="transactions" />{t('receipts.openTransaction')}</Link>}
                    {!['Posted', 'Discarded', 'Expired'].includes(scan.status) && scan.canManage !== false && <AverioButton disabled={remove.isPending} onClick={() => { remove.reset(); setDiscard(scan); }}>{t('receipts.discard')}</AverioButton>}
                </div></details>

            </li>)}
        </ul>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4 dark:border-slate-700">
                <p className="text-xs" role="status">{t('receipts.overview.showing', { from: filteredRows.length ? currentPage * receiptPageSize + 1 : 0, to: Math.min((currentPage + 1) * receiptPageSize, filteredRows.length), count: filteredRows.length })}</p>
                <div className="flex flex-wrap gap-2">
                    <AverioButton disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{t('receipts.overview.previous')}</AverioButton>
                    <AverioButton disabled={(currentPage + 1) * receiptPageSize >= filteredRows.length} onClick={() => setPage(currentPage + 1)}>{t('receipts.overview.next')}</AverioButton>
                    {inbox.hasNextPage && <AverioButton disabled={inbox.isFetching} onClick={() => void inbox.fetchNextPage()}>{t('receipts.loadMore')}</AverioButton>}
                </div>
            </div>
            {inbox.hasNextPage && <p className="px-4 pb-4 text-xs text-slate-600 dark:text-slate-300">{t('receipts.overview.olderHelp')}</p>}
        </AverioCard>
        {watch && <ReceiptReviewWatcher userId={userId} householdId={householdId} scan={watch.scan} token={watch.token}
            loading={loadingReviewId !== null} loadError={reviewLoadError}
            onStart={() => void openReview(watch.scan, watch.token)}
            onClose={() => { setWatch(null); setReviewLoadError(''); void refresh(); }}
            photoAction={watch.scan.imageAvailable ? <ReceiptPhoto householdId={householdId} scan={watch.scan} buttonOnly /> : undefined} />}
        {review?.draft && <TransactionEditor key={review.id + ':' + (reviewToken ?? 'private')} userId={userId} householdId={householdId} transaction={null}
            receiptDraft={review.draft} savedReceiptReview={savedReview} receiptReviewRevision={reviewRevision}
            receiptReviewScanId={review.id} receiptScanVersion={review.version} sharedReceipt={review.sharedForReview}
            receiptReviewToken={reviewToken} receiptReviewLeaseLost={lostEditingAccess}
            receiptReviewReconnecting={reconnecting} onHandOverReview={handOverReview}
            receiptReviewRequestedBy={presence.data?.requestedByMemberId ?? null}
            onShareReceiptReview={review.canManage !== false && !review.sharedForReview ? () => {
                updateSharing.reset(); setSharing(review); setReview(null);
            } : undefined}
            receiptEvidence={<ReceiptEvidence householdId={householdId} scan={review} onMatch={() => setMatching(review.id)} />}
            receiptPhotoAction={review.imageAvailable ? <ReceiptPhoto householdId={householdId} scan={review} buttonOnly /> : undefined}
            receiptComparison={review.imageAvailable ? <ReceiptPhoto householdId={householdId} scan={review} comparison /> : undefined}
            onSaveReceipt={async (request, currency, reviewedTotal, rememberCategoryRules, expectedReviewVersion) => {
                await post.mutateAsync({ scan: review, request, currency, reviewedTotal, rememberCategoryRules,
                    editorToken: reviewToken, expectedReviewVersion });
            }}
            busy={post.isPending} onCancel={closeReview} />}
        {manual && <TransactionEditor key={'manual-' + manual.id} userId={userId} householdId={householdId} transaction={null}
            receiptEvidence={<><p>{t('receipts.manualHelp')}</p><ReceiptPhoto householdId={householdId} scan={manual} /></>}
            receiptPhotoAction={<ReceiptPhoto householdId={householdId} scan={manual} buttonOnly />}
            onSave={request => manualSave.mutateAsync(request).then(() => undefined)} busy={manualSave.isPending} onCancel={() => setManual(null)} />}
        {sharing && <AverioDialog open title={t(sharing.sharedForReview ? 'receipts.stopSharing' : 'receipts.shareReview')} closeLabel={t('common.actions.close')}
            onDismiss={() => setSharing(null)} actions={<><AverioButton onClick={() => setSharing(null)}>{t('common.actions.cancel')}</AverioButton>
                <AverioButton variant="primary" disabled={updateSharing.isPending} onClick={() => updateSharing.mutate(sharing)}>{t(sharing.sharedForReview ? 'receipts.stopSharing' : 'receipts.shareReview')}</AverioButton></>}>
            <p>{t(sharing.sharedForReview ? 'receipts.stopSharingConfirm' : 'receipts.shareReviewConfirm')}</p>
            {updateSharing.isError && <p role="alert" className="text-red-700 dark:text-red-300">{updateSharing.error.message}</p>}
        </AverioDialog>}
        {matching && <MatchingReceipt userId={userId} householdId={householdId} id={matching} onClose={() => setMatching(null)} />}
        {photo && <AverioDialog open title={t('receipts.viewPhoto')} closeLabel={t('common.actions.close')} onDismiss={() => setPhoto(null)} actions={<AverioButton onClick={() => setPhoto(null)}>{t('common.actions.close')}</AverioButton>}>
            <p className="mb-3 text-sm">{t('receipts.imageExpires', { date: new Date(photo.expiresAt).toLocaleDateString(i18n.resolvedLanguage ?? i18n.language) })}</p>
            <ReceiptPhoto householdId={householdId} scan={photo} />
        </AverioDialog>}
        {discard && <AverioDialog open title={t(discard.status === 'Posted' ? 'receipts.deletePhoto' : 'receipts.discard')} closeLabel={t('common.actions.close')} busy={remove.isPending} onDismiss={() => setDiscard(null)}
            actions={<><AverioButton disabled={remove.isPending} onClick={() => setDiscard(null)}>{t('common.actions.cancel')}</AverioButton><AverioButton variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(discard)}>{t(discard.status === 'Posted' ? 'receipts.deletePhoto' : 'receipts.discard')}</AverioButton></>}>
            <p>{t(discard.status === 'Posted' ? 'receipts.deletePhotoHelp' : 'receipts.discardHelp')}</p>{remove.isError && <p role="alert">{remove.error.message}</p>}
        </AverioDialog>}
    </section>;
}

function SelectedReceipt({ file, status }: { file: File; status: string | null }) {
    const { t } = useTranslation();
    const preview = useRef<HTMLImageElement>(null);
    useEffect(() => {
        const url = URL.createObjectURL(file);
        if (preview.current) preview.current.src = url;
        return () => URL.revokeObjectURL(url);
    }, [file]);
    return <div className="flex min-w-0 items-center gap-3">
        <img ref={preview} alt={t('receipts.selectedPhoto')} className="max-h-80 w-1/2 shrink-0 rounded-lg bg-white object-contain" />
        <div className="min-w-0"><p className="font-semibold">{t(status ? 'receipts.status.' + status : 'receipts.readyToScan')}</p><p className="break-all text-sm text-slate-600 dark:text-slate-300">{file.name}</p></div>
    </div>;
}

function ReceiptEvidence({ householdId, scan, onMatch }: { householdId: string; scan: ReceiptScanResult; onMatch: () => void }) {
    const { t } = useTranslation();
    return <div className="grid gap-3">
        {scan.possibleDuplicate && <p role="alert" className="text-sm text-amber-900 dark:text-amber-200">{t('receipts.duplicate')} <AverioButton onClick={onMatch}>{t('receipts.viewMatch')}</AverioButton></p>}
        <ul className="space-y-1 text-sm text-amber-900 dark:text-amber-200">{scan.draft?.warnings.filter(warning => warning !== 'review_required' && warning !== 'verification_incomplete').map(warning => <li key={warning}>{t('receipts.warnings.' + warning, { defaultValue: t('receipts.warnings.review_required') })}</li>)}</ul>
        {scan.imageAvailable && <details className="rounded-xl border border-slate-200 dark:border-slate-700 lg:hidden">
            <summary className="min-h-11 cursor-pointer px-3 py-2.5 font-semibold">{t('receipts.viewPhoto')}</summary>
            <div className="grid gap-2 px-3 pb-3"><ReceiptPhoto householdId={householdId} scan={scan} /></div>
        </details>}
        <details className="rounded-xl border border-slate-200 px-3 dark:border-slate-700">
            <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">{t('receipts.observations')}</summary>
            <InfoPopover label={t('receipts.observations')}>{t('receipts.observationsHelp')}</InfoPopover>
            <ul className="grid gap-2 pb-3 text-sm">{scan.draft?.lines.map((line, index) => <li key={index} className="flex flex-wrap justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-700">
                <span className="min-w-0 break-words">{line.description} <span className="text-xs">({t('receipts.kinds.' + line.kind)})</span></span><span>{line.amount ?? t('receipts.unknownAmount')}</span>
            </li>)}</ul>
        </details>
    </div>;
}


function ReceiptPhoto({ householdId, scan, buttonOnly = false, comparison = false }: { householdId: string; scan: ReceiptScanResult; buttonOnly?: boolean; comparison?: boolean }) {
    const { t } = useTranslation();
    const [imageFailed, setImageFailed] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [zoom, setZoom] = useState(100);
    const [rotation, setRotation] = useState(0);
    const src = `${API_BASE_URL}/api/v1/households/${encodeURIComponent(householdId)}/receipt-scans/${encodeURIComponent(scan.id)}/image`;
    const retry = <p role="alert">{t('receipts.imageFailed')} <AverioButton onClick={() => setImageFailed(false)}>{t('receipts.retry')}</AverioButton></p>;
    return <>
        {comparison && (!imageFailed ? <ReceiptPhotoViewer comparison src={src} zoom={zoom} rotation={rotation}
            onZoom={setZoom} onRotate={setRotation} onError={() => setImageFailed(true)} /> : retry)}
        {!buttonOnly && !comparison && (!imageFailed ? <img src={src} alt={t('receipts.imageAlt')} className="max-h-80 w-full rounded-xl bg-slate-100 object-contain dark:bg-slate-900" onError={() => { receiptLog('photo.load_failed', { scanId: scan.id }, 'warn'); setImageFailed(true); }} /> : retry)}
        <AverioButton className="self-center" aria-label={t('receipts.expandPhoto')} title={t('receipts.expandPhoto')}
            onClick={() => { setZoom(100); setExpanded(true); }}>
            {buttonOnly && <svg viewBox="0 0 24 24" className="size-5 min-[601px]:hidden" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="9" cy="9" r="2" /><path d="m3 17 5-4 4 3 4-5 5 6" />
            </svg>}
            <span className={buttonOnly ? 'max-[600px]:sr-only' : undefined}>{t('receipts.expandPhoto')}</span>
        </AverioButton>
        {expanded && <AverioDialog open wide title={t('receipts.expandPhoto')} closeLabel={t('common.actions.close')} onDismiss={() => setExpanded(false)}
            actions={<AverioButton onClick={() => setExpanded(false)}>{t('common.actions.close')}</AverioButton>}>
            {!imageFailed ? <ReceiptPhotoViewer src={src} zoom={zoom} rotation={rotation}
                onZoom={setZoom} onRotate={setRotation} onError={() => setImageFailed(true)} /> : retry}
        </AverioDialog>}
    </>;
}

function MatchingReceipt({ userId, householdId, id, onClose }: { userId: string; householdId: string; id: string; onClose: () => void }) {
    const { t, i18n } = useTranslation();
    const match = useQuery({
        queryKey: [...receiptKeys.all(userId, householdId), 'match', id],
        staleTime: 0,
        queryFn: async ({ signal }) => {
            const source = await receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdGet({ householdId, id }, { signal });
            return source.matchingReceiptId ? receiptsApi.apiV1HouseholdsHouseholdIdReceiptScansIdGet({ householdId, id: source.matchingReceiptId }, { signal }) : null;
        },
    });
    return <AverioDialog open title={t('receipts.matchTitle')} closeLabel={t('common.actions.close')} onDismiss={onClose}
        actions={<AverioButton onClick={onClose}>{t('common.actions.close')}</AverioButton>}>
        {match.isPending && <p role="status">{t('common.status.loading')}</p>}
        {match.isError && <p role="alert">{match.error.message} <AverioButton onClick={() => void match.refetch()}>{t('receipts.retry')}</AverioButton></p>}
        {match.isSuccess && !match.data && <p>{t('receipts.noMatch')}</p>}
        {match.data && <div className="grid gap-3">
            <p className="font-bold">{match.data.draft?.merchant || t('receipts.receipt')}</p>
            <p>{new Date(match.data.createdAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language)}  {t('receipts.status.' + match.data.status, { defaultValue: t('receipts.status.Unknown') })}</p>
            {match.data.draft && <p>{match.data.draft.total} {match.data.draft.currency}</p>}
            {match.data.imageAvailable && <ReceiptPhoto householdId={householdId} scan={match.data} />}
            {match.data.postedTransactionId && <Link to="/app/transactions" search={{ transaction: match.data.postedTransactionId }} className="inline-flex min-h-11 items-center font-semibold text-emerald-700 dark:text-emerald-300">{t('receipts.openTransaction')}</Link>}
        </div>}
    </AverioDialog>;
}



