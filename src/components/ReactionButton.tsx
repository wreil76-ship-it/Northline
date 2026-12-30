"use client";

import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { REACTIONS, type Reaction, type ReactionCounts } from "@/lib/reactions";
import styles from "./PostCard.module.css";

const HOLD_MS = 420;
const MOVE_THRESHOLD = 10;

export function ReactionButton({ current, total, counts, onReact, compact=false }: {
  current: Reaction | null;
  total: number;
  counts: ReactionCounts;
  onReact: (reaction: Reaction | null) => Promise<void>;
  compact?:boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const pending = useRef(false);
  const selected = REACTIONS.find((option) => option.value === current);

  function cancelHold() {
    if (hold.current !== null) clearTimeout(hold.current);
    hold.current = null;
    pointer.current = null;
  }

  function startHold(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || pending.current) return;
    suppressClick.current = false;
    cancelHold();
    pointer.current = { x: event.clientX, y: event.clientY };
    hold.current = setTimeout(() => {
      suppressClick.current = true;
      setOpen(true);
      cancelHold();
    }, HOLD_MS);
  }

  function moved(event: ReactPointerEvent<HTMLButtonElement>) {
    if (pointer.current && Math.hypot(event.clientX - pointer.current.x, event.clientY - pointer.current.y) > MOVE_THRESHOLD) {
      suppressClick.current = true;
      cancelHold();
    }
  }

  async function choose(reaction: Reaction | null) {
    if (pending.current) return;
    if (open) toggle.current?.focus();
    setOpen(false);
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await onReact(reaction);
    } catch {
      setError("Couldn’t update your reaction. Try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  useEffect(() => cancelHold, []);

  useEffect(() => {
    if (!open) return;
    (picker.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ??
      picker.current?.querySelector<HTMLButtonElement>("button"))?.focus();
    function dismiss(event: globalThis.PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <div
      className="post-reactions"
      ref={root}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        setOpen(false);
        toggle.current?.focus();
      }}
    >
      <button
        type="button"
        className={selected ? "on" : ""}
        aria-pressed={selected !== undefined}
        aria-label={`${selected ? selected.label : "Like"}, ${total} total reactions`}
        aria-disabled={busy}
        title="Press and hold to choose another reaction"
        onPointerDown={startHold}
        onPointerMove={moved}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
        onContextMenu={(event) => {
          if (pointer.current || suppressClick.current) event.preventDefault();
        }}
        onClick={(event) => {
          if (suppressClick.current && event.detail > 0) {
            suppressClick.current = false;
            return;
          }
          void choose(selected ? null : "like");
        }}
      >
        {selected ? <span aria-hidden="true">{selected.emoji} </span> : compact ? <>
          <svg className="post-action-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            <path d="M10 17s-7-4.2-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 17 8c0 4.8-7 9-7 9Z"/>
          </svg><span className={styles.actionLabel}>Like</span>
        </> : "Like "}{total}
      </button>
      <button
        ref={toggle}
        type="button"
        aria-label="Choose a reaction"
        aria-expanded={open}
        aria-controls={id}
        aria-disabled={busy}
        className="reaction-toggle"
        onClick={() => {
          if (!pending.current) setOpen((value) => !value);
        }}
      >
        <span aria-hidden="true">▾</span>
      </button>
      <div id={id} ref={picker} className="reaction-picker" role="group" aria-label="Post reactions" hidden={!open}>
        {REACTIONS.map(({ value, label, emoji }) => (
          <button
            key={value}
            type="button"
            aria-pressed={current === value}
            aria-label={`${label}, ${counts[value] ?? 0} reactions`}
            title={label}
            className={current === value ? "on" : ""}
            onClick={() => void choose(current === value ? null : value)}
          >
            <span aria-hidden="true">{emoji}</span>
          </button>
        ))}
      </div>
      {error ? <span className="small reaction-error" role="status">{error}</span> : null}
    </div>
  );
}
