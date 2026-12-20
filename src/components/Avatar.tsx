"use client";

import { useEffect, useState } from "react";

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
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        className={classes}
        src={src}
        alt={`${name} profile picture`}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className={classes} style={{ background: color, width: size, height: size }} aria-hidden="true">
      {initial}
    </div>
  );
}
