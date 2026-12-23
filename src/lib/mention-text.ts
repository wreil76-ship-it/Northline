export type MentionDraft = { start: number; end: number; query: string };
export type MentionSuggestion = { handle: string; displayName: string };

// Only explicit tags; a word/email/URL immediately before @ is not a tag.
const LINK_OR_MENTION = /(?<![\p{L}\p{N}\p{M}_@./:+%=-])(?:https?:\/\/|www\.|(?:(?:m|music)\.)?youtube\.com(?=[/?#])|youtu\.be(?=\/))[^\s<>"'“”‘’\\]+|(?<![\p{L}\p{N}\p{M}_@./:+%=-])@[a-z0-9._]{3,20}(?![a-z0-9._])/giu;
const LINK_START = /(?:https?:\/\/|www\.|(?:(?:m|music)\.)?youtube\.com[/?#]|youtu\.be\/)/iu;
export const MENTION_HANDLE = /^[a-z0-9._]{3,20}$/;
export const MENTION_QUERY = /^[a-z0-9._]{1,20}$/i;
export function explicitMentions(text: string): string[] {
  return Array.from(new Set(Array.from(text.matchAll(LINK_OR_MENTION))
    .map(m => m[0]).filter(token => token.startsWith("@")).map(token => token.slice(1).toLowerCase())));
}

// Replace only the token at a collapsed caret, preserving the surrounding draft.
export function activeMention(body: string, selectionStart: number, selectionEnd: number): MentionDraft | null {
  if (selectionStart !== selectionEnd || selectionStart < 0 || selectionStart > body.length) return null;
  const before = body.slice(0, selectionStart);
  const token = /(?<![\p{L}\p{N}\p{M}_@./:+%=-])@([a-z0-9._]{1,20})$/iu.exec(before);
  if (!token) return null;
  const word = before.slice(0, token.index).match(/[^\s]*$/u)?.[0] ?? "";
  if (LINK_START.test(word)) return null;
  const suffix = /^[a-z0-9._]*/i.exec(body.slice(selectionStart))?.[0] ?? "";
  if (token[1].length + suffix.length > 20) return null;
  return { start: token.index, end: selectionStart + suffix.length, query: token[1].toLowerCase() };
}

export function completeMention(body: string, draft: MentionDraft, handle: string) {
  if (!MENTION_HANDLE.test(handle)) return null;
  const after = body.slice(draft.end);
  const inserted = "@" + handle + (after ? "" : " ");
  const next = body.slice(0, draft.start) + inserted + after;
  return next.length <= 2000 ? { body: next, cursor: draft.start + inserted.length } : null;
}
