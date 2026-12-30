"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { api } from "@/lib/client";
import { activeMention, completeMention, MENTION_HANDLE, type MentionSuggestion } from "@/lib/mention-text";

export function MentionTextarea({ input, body, onChange, label, placeholder, disabled, rows, onFocus }: {
  input: RefObject<HTMLTextAreaElement | null>;
  body: string;
  onChange: (body: string) => void;
  label: string;
  placeholder: string;
  disabled: boolean;
  rows?: number;
  onFocus?: () => void;
}) {
  const listId = useId();
  const [caret, setCaret] = useState<[number, number] | null>(null);
  const [result, setResult] = useState<{ query: string; people: MentionSuggestion[] } | null>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState("");
  const pendingSelection = useRef<number | null>(null);
  const draft = !disabled && caret ? activeMention(body, ...caret) : null;
  const key = draft ? body + ":" + draft.start + ":" + caret?.[0] : "";
  const query = draft && key !== dismissed ? draft.query : "";
  const suggestions = result?.query === query && query ? result.people : [];

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const data = await api<{ people: MentionSuggestion[] }>(
          "/api/mentions?q=" + encodeURIComponent(query), { signal: controller.signal, cache: "no-store" });
        if (!controller.signal.aborted) {
          setResult({ query, people: data.people.filter(p => MENTION_HANDLE.test(p.handle)).slice(0, 8) });
          setActive(0);
        }
      } catch {
        if (!controller.signal.aborted) setResult({ query, people: [] });
      }
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);
  useEffect(() => {
    if (pendingSelection.current !== null && input.current) {
      const cursor = pendingSelection.current;
      pendingSelection.current = null;
      input.current.focus({ preventScroll: true });
      input.current.setSelectionRange(cursor, cursor);
      setCaret([cursor, cursor]);
    }
  }, [body, input]);

  function readCaret(node: HTMLTextAreaElement) {
    setCaret([node.selectionStart, node.selectionEnd]);
  }
  function choose(person: MentionSuggestion) {
    if (disabled || !draft || !input.current || !suggestions.includes(person)) return;
    const current = activeMention(input.current.value, input.current.selectionStart, input.current.selectionEnd);
    if (!current || current.start !== draft.start || current.query !== query || current.end !== draft.end) return;
    const completed = completeMention(body, current, person.handle);
    if (!completed) return;
    setDismissed(completed.body + ":" + current.start + ":" + completed.cursor);
    setResult(null);
    if (completed.body === body) {
      input.current.focus({ preventScroll: true });
      input.current.setSelectionRange(completed.cursor, completed.cursor);
      setCaret([completed.cursor, completed.cursor]);
      return;
    }
    pendingSelection.current = completed.cursor;
    setCaret(null);
    onChange(completed.body);
  }

  return <div className="mention-field" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setCaret(null);
      setResult(null);
    }
  }}>
    <textarea ref={input} aria-label={label} aria-autocomplete="list"
      aria-controls={suggestions.length ? listId : undefined}
      aria-activedescendant={suggestions.length ? listId + "-" + Math.min(active, suggestions.length - 1) : undefined}
      rows={rows} disabled={disabled} value={body} maxLength={2000} placeholder={placeholder}
      onFocus={event => { readCaret(event.currentTarget); onFocus?.(); }}
      onSelect={event => readCaret(event.currentTarget)}
      onClick={event => readCaret(event.currentTarget)}
      onChange={event => { readCaret(event.currentTarget); onChange(event.currentTarget.value); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" && query) {
          event.preventDefault(); setDismissed(key); setResult(null);
        } else if (suggestions.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          setActive(index => (index + (event.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length);
        } else if (suggestions.length && event.key === "Enter") {
          event.preventDefault(); choose(suggestions[Math.min(active, suggestions.length - 1)]);
        }
      }}
    />
    {suggestions.length ? <div id={listId} className="mention-results" role="listbox" aria-label="Tag a member">
      {suggestions.map((person, index) => <button key={person.handle} type="button" role="option"
        id={listId + "-" + index} aria-selected={index === active}
        onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(index)}
        onClick={() => choose(person)}>
        <strong>{person.displayName}</strong><span>@{person.handle}</span>
      </button>)}
    </div> : null}
  </div>;
}
