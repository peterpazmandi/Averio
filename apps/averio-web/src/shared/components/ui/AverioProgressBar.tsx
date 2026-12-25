/** Keep native progress semantics while styling both Chromium/WebKit and
 * Firefox explicitly. Native accent-color alone is not consistent in dark mode. */
export function AverioProgressBar({ label, value, max, tone = 'primary' }: {
    label: string;
    value: number;
    max: number;
    tone?: 'primary' | 'warning';
}) {
    const limit = Math.max(1, max);
    const fill = tone === 'warning'
        ? '[&::-webkit-progress-value]:bg-amber-500 [&::-moz-progress-bar]:bg-amber-500'
        : '[&::-webkit-progress-value]:bg-primary-500 [&::-moz-progress-bar]:bg-primary-500';
    return <progress aria-label={label} max={limit} value={Math.min(limit, Math.max(0, value))}
        className={'block h-2 w-full appearance-none overflow-hidden rounded-full border-0 bg-slate-200 dark:bg-slate-700 '
            + '[&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-slate-200 dark:[&::-webkit-progress-bar]:bg-slate-700 '
            + '[&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:rounded-full '
            + fill} />;
}
