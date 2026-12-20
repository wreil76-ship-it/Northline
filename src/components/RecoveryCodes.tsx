"use client";

import { useState } from "react";

export function RecoveryCodesPanel({
  codes,
  onContinue,
  continueLabel = "I saved these codes",
}: {
  codes: string[];
  onContinue: () => void;
  continueLabel?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copyCodes() {
    const text = codes.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="stack">
      <p className="muted">
        Each code works once if you forget your password. Save them somewhere safe before you continue.
        We cannot show this set again. If you leave this screen, generate a new set in Privacy settings.
      </p>
      <ul className="recovery-codes">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <button className="ghost" type="button" onClick={copyCodes}>
        {copied ? "Copied" : "Copy codes"}
      </button>
      <button className="primary" type="button" onClick={onContinue}>
        {continueLabel}
      </button>
    </div>
  );
}
