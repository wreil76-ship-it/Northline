"use client";

import { useEffect, useState } from "react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISS_KEY = "giver-install-dismissed";

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

function isIos(): boolean {
  const ua = window.navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) || (window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1);
}

export function PwaSupport() {
  const [deferred, setDeferred] = useState<InstallPromptEvent | null>(null);
  const [iosHint, setIosHint] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      }
    } catch { /* optional in embedded browsers */ }

    let dismissed = false;
    try { dismissed = localStorage.getItem(DISMISS_KEY) === "1"; } catch { /* storage may be unavailable */ }
    if (isStandalone() || dismissed) return;

    if (isIos()) {
      setIosHint(true);
      setVisible(true);
      return;
    }

    function onPrompt(event: Event) {
      event.preventDefault();
      setDeferred(event as InstallPromptEvent);
      setVisible(true);
    }
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  function dismiss() {
    try { localStorage.setItem(DISMISS_KEY, "1"); } catch { /* dismiss for this page */ }
    setVisible(false);
  }

  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice.catch(() => undefined);
    setDeferred(null);
    setVisible(false);
  }

  if (!visible) return null;

  return (
    <div className="install-banner" role="dialog" aria-label="Install Giv'er">
      <div>
        <b>Install Giv'er</b>
        {iosHint ? (
          <p className="small muted">Tap Share, then Add to Home Screen.</p>
        ) : (
          <p className="small muted">Add Giv'er to your home screen for a full-screen app.</p>
        )}
      </div>
      <div className="row">
        {!iosHint ? (
          <button className="primary" type="button" onClick={install}>
            Install
          </button>
        ) : null}
        <button className="ghost" type="button" onClick={dismiss}>
          Not now
        </button>
      </div>
    </div>
  );
}
