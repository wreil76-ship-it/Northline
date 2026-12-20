export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="21" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="24" cy="24" r="14.5" fill="none" stroke="currentColor" strokeWidth="0.8" opacity="0.45" />
      <path d="M24 6.5 L27.2 22.2 L24 20.2 L20.8 22.2 Z" fill="#c4454f" />
      <path d="M24 41.5 L21.2 26.4 L24 28.2 L26.8 26.4 Z" fill="currentColor" opacity="0.7" />
      <path d="M6.5 24 L22.2 20.8 L20.2 24 L22.2 27.2 Z" fill="currentColor" opacity="0.55" />
      <path d="M41.5 24 L25.8 27.2 L27.8 24 L25.8 20.8 Z" fill="currentColor" opacity="0.55" />
      <circle cx="24" cy="24" r="2.1" fill="#c4454f" />
    </svg>
  );
}
