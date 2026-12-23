export function FounderBadge({ earned }: { earned?: boolean }) {
  if (earned !== true) return null;
  return <span className="founder-badge" role="img" aria-label="1st 100 founding member" title="1st 100 founding member">1st 100</span>;
}
