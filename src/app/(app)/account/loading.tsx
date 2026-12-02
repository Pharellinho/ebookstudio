/* The Settings page's own skeleton: header, tab row, plan hero, two cards. */
export default function SettingsLoading() {
  return (
    <div className="mx-auto w-full max-w-4xl animate-pulse motion-reduce:animate-none" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <div className="mb-8">
        <div className="h-9 w-40 rounded-lg bg-muted" />
        <div className="mt-3 h-4 w-72 max-w-full rounded bg-muted" />
      </div>
      <div className="mb-8 flex gap-6 border-b border-border pb-3">
        <div className="h-4 w-20 rounded bg-muted" />
        <div className="h-4 w-20 rounded bg-muted" />
        <div className="h-4 w-20 rounded bg-muted" />
      </div>
      <div className="h-56 rounded-2xl border border-border bg-background shadow-sm" />
      <div className="mt-6 h-40 rounded-2xl border border-border bg-background" />
      <div className="mt-6 h-40 rounded-2xl border border-border bg-background" />
    </div>
  );
}
