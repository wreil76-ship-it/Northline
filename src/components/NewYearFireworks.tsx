"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import styles from "./NewYearFireworks.module.css";
import { NEW_YEAR_START, NEW_YEAR_END } from "@/lib/new-year";

function Burst({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 120 120" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
        <path d="M60 33V12 M74 36l10-18 M83 46l19-10 M87 60h21 M83 74l19 10 M74 83l10 19 M60 87v21 M46 83l-10 19 M37 74l-19 10 M33 60H12 M37 46L18 36 M46 36L36 18" />
        <path opacity=".65" d="M60 47v-7 M69 50l4-6 M73 56l6-3 M73 64l6 3 M69 70l4 6 M60 73v7 M51 70l-4 6 M47 64l-6 3 M47 56l-6-3 M51 50l-4-6" />
      </g>
      <g fill="currentColor">
        <circle cx="60" cy="5" r="1.8" /><circle cx="89" cy="10" r="1.5" />
        <circle cx="110" cy="31" r="1.5" /><circle cx="115" cy="60" r="1.8" />
        <circle cx="110" cy="89" r="1.5" /><circle cx="89" cy="110" r="1.5" />
        <circle cx="60" cy="115" r="1.8" /><circle cx="31" cy="110" r="1.5" />
        <circle cx="10" cy="89" r="1.5" /><circle cx="5" cy="60" r="1.8" />
        <circle cx="10" cy="31" r="1.5" /><circle cx="31" cy="10" r="1.5" />
      </g>
    </svg>
  );
}

export function NewYearFireworks() {
  const pathname = usePathname();
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const expired = useRef(false);

  useEffect(() => {
    if (pathname !== "/") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function synchronize() {
      if (timer !== undefined) clearTimeout(timer);
      const now = Date.now();
      if (now >= NEW_YEAR_END) expired.current = true;
      setActive(!expired.current && now >= NEW_YEAR_START && now < NEW_YEAR_END);
      setVisible(!document.hidden);
      const next = now < NEW_YEAR_START ? NEW_YEAR_START : NEW_YEAR_END;
      // Boundary-based timer; recheck once per minute for clock corrections
      // and after tab wake. No timer remains after the one-time event.
      if (!expired.current && now < NEW_YEAR_END) timer = setTimeout(synchronize, Math.min(60_000, next - now));
    }
    synchronize();
    document.addEventListener("visibilitychange", synchronize);
    window.addEventListener("pageshow", synchronize);
    window.addEventListener("focus", synchronize);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener("visibilitychange", synchronize);
      window.removeEventListener("pageshow", synchronize);
      window.removeEventListener("focus", synchronize);
    };
  }, [pathname]);

  if (pathname !== "/" || !active || Date.now() >= NEW_YEAR_END) return null;
  return (
    <>
      <div className={styles.greeting} data-new-year-celebration="">
        <strong><span aria-hidden="true">✦ </span>Happy New Year, Giv’er!<span aria-hidden="true"> ✦</span></strong>
        <button type="button" className={styles.toggle} onClick={() => setPaused(value => !value)}>
          {paused ? "Resume fireworks" : "Pause fireworks"}
        </button>
      </div>
      {!paused && visible && (
        <div className={styles.sky} aria-hidden="true" data-new-year-fireworks="">
          <Burst className={styles.gold} />
          <Burst className={styles.red} />
          <Burst className={styles.teal} />
        </div>
      )}
    </>
  );
}
