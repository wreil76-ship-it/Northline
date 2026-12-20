export function Avatar({
  name,
  color,
  src,
  size = 42,
  className = "",
}: {
  name: string;
  color: string;
  src?: string | null;
  size?: number;
  className?: string;
}) {
  const initial = name.trim().slice(0, 1).toUpperCase() || "?";
  const classes = ["avatar", className].filter(Boolean).join(" ");
  if (src) {
    return (
      <img
        className={classes}
        src={src}
        alt={`${name} profile picture`}
        width={size}
        height={size}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <div className={classes} style={{ background: color, width: size, height: size }} aria-hidden="true">
      {initial}
    </div>
  );
}
