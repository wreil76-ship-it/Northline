import Link from "next/link";
import type { ReactNode } from "react";

// Consume URLs before mentions and hashtags so URL queries and fragments stay intact.
const TOKEN = /(?<![\p{L}\p{N}\p{M}_@./:+%=-])(?:https?:\/\/|www\.|(?:(?:m|music)\.)?youtube\.com(?=[/?#])|youtu\.be(?=\/))[^\s<>"'“”‘’\\]+|#[\p{L}\p{N}._]{1,40}|(?<![\p{L}\p{N}\p{M}_@./:+%=-])@[a-z0-9._]{3,20}(?![a-z0-9._])/giu;
const CLOSING_PAIRS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

function splitUrl(value: string): [string, string] {
  let end = value.length;
  while (end > 0) {
    const last = value[end - 1];
    const open = CLOSING_PAIRS[last];
    if (open) {
      let balance = 0;
      for (let i = 0; i < end; i++) {
        if (value[i] === open) balance++;
        if (value[i] === last) balance--;
      }
      if (balance >= 0) break;
    } else if (!/[.,!?;:…]/u.test(last)) {
      break;
    }
    end--;
  }
  return [value.slice(0, end), value.slice(end)];
}

function webAddress(value: string): string | null {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : "https://" + value);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

export function RichText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(TOKEN)) {
    const index = match.index;
    const token = match[0];
    parts.push(text.slice(offset, index));
    offset = index + token.length;
    if (token.startsWith("#")) {
      parts.push(
        <Link key={index} href={"/search?q=" + encodeURIComponent(token)} className="muted">
          {token}
        </Link>,
      );
    } else if (token.startsWith("@")) {
      parts.push(
        <Link key={index} href={"/u/" + token.slice(1).toLowerCase()}>
          {token}
        </Link>,
      );
    } else {
      const [label, suffix] = splitUrl(token);
      const href = webAddress(label);
      if (href) {
        parts.push(
          <a key={index} className="post-external-link" href={href} target="_blank" rel="noopener noreferrer ugc nofollow">
            {label}
          </a>,
          suffix,
        );
      } else {
        parts.push(token);
      }
    }
  }
  parts.push(text.slice(offset));
  return <>{parts}</>;
}

export function timeAgo(value: string): string {
  const delta = Date.now() - new Date(value).getTime();
  const minutes = Math.max(1, Math.round(delta / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}
