import Link from "next/link";

export function RichText({ text }: { text: string }) {
  const parts = text.split(/([#@][\p{L}\p{N}._]{1,40})/gu);
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith("#") && part.length > 1) {
          return (
            <Link key={index} href={`/search?q=${encodeURIComponent(part)}`} className="muted">
              {part}
            </Link>
          );
        }
        if (part.startsWith("@") && part.length > 1) {
          return (
            <Link key={index} href={`/u/${part.slice(1).toLowerCase()}`}>
              {part}
            </Link>
          );
        }
        return <span key={index}>{part}</span>;
      })}
    </>
  );
}

export function timeAgo(value: string): string {
  const delta = Date.now() - new Date(value).getTime();
  const minutes = Math.max(1, Math.round(delta / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}
