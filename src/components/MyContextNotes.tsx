"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
type Note = { id: string; body: string; status: "pending" | "published" | "declined" | "withdrawn" };

export function MyContextNotes() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api<{ notes: Note[] }>("/api/context-notes").then(
      (data) => { if (active) setNotes(data.notes); },
      (err: Error) => { if (active) setError(err.message); },
    );
    return () => { active = false; };
  }, []);
  async function withdraw(note: Note) {
    if (busy || !window.confirm("Withdraw this Context Note?")) return;
    setBusy(note.id);
    setError("");
    try {
      await api(`/api/context-notes?id=${note.id}`, { method: "DELETE" });
      setNotes((prev) => prev?.map((item) => item.id === note.id ? { ...item, status: "withdrawn" } : item) ?? null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }
  return <section className="panel stack">
    <h2>My Context Notes</h2>
    {error ? <p className="small error" role="alert">{error}</p> : null}
    {notes?.length === 0 ? <p className="muted">You haven’t suggested any notes yet.</p> : null}
    {notes?.map((note) => <div className="quote stack" key={note.id}>
      <p>{note.body}</p>
      <div className="spread">
        <span className="badge">{note.status === "pending" ? "Awaiting review" : note.status === "published" ? "Approved" : note.status}</span>
        {note.status === "pending" || note.status === "published" ?
          <button type="button" className="ghost" disabled={!!busy} onClick={() => void withdraw(note)}>Withdraw</button> : null}
      </div>
    </div>)}
  </section>;
}
