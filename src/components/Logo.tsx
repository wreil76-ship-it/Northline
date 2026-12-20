export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="30" fill="#243140" />
      <path
        d="M16.5 41.5c1.8-9.2 10.4-15.4 22.2-13.8 8.2 1.1 14.3 6.6 14.3 13.4 0 7.4-7.6 12.4-19.2 12.4-10.2 0-17.8-4.8-17.3-12Z"
        fill="#cbbba6"
      />
      <path d="M27 41.2c5.4-2.2 13.2-1.4 17.6 3.2-5.4 3.4-12.4 3.2-17.6-3.2Z" fill="#8f8376" />
      <path d="M49.2 38.8c5.2-.4 8.4 2.4 7.6 6.2-3.6-.4-6.4-2.4-7.6-6.2Z" fill="#1a1d22" />
      <path
        d="M23.8 41.2c-1.6-7.6.2-15.8 7.4-21.4"
        fill="none"
        stroke="#14171c"
        strokeWidth="6.4"
        strokeLinecap="round"
      />
      <ellipse cx="33.6" cy="16.4" rx="7.4" ry="6.3" fill="#14171c" />
      <path
        d="M29.4 17.6c1.8 3.6 6.6 4.6 9.6 1.8"
        fill="none"
        stroke="#f7f4ee"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M40.2 15.6 49.4 17.4 40.2 19.4Z" fill="#e0a03a" />
      <circle cx="35.4" cy="14.4" r="1.15" fill="#f7f4ee" />
    </svg>
  );
}
