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

type AppleBrowser = "chrome" | "safari" | "other";

function appleMobileBrowser(): AppleBrowser | null {
  const { userAgent: ua, platform, maxTouchPoints } = window.navigator;
  // iPadOS desktop mode can identify as a Mac. Touch capability distinguishes it.
  const appleMobile = /iphone|ipad|ipod/i.test(ua) || (platform === "MacIntel" && maxTouchPoints > 1);
  if (!appleMobile) return null;
  // Embedded browsers may not expose the operating system's Add to Home Screen menu.
  if (/Twitter|FBAN|FBAV|Instagram|GSA\/|FxiOS\/|EdgiOS\/|OPiOS\//i.test(ua)) return "other";
  if (/CriOS\/|Chrome\/|Chromium\//i.test(ua)) return "chrome";
  if (/Version\/[^ ]+.*Safari\//i.test(ua)) return "safari";
  return "other";
}

export function PwaSupport() {
  const [deferred, setDeferred] = useState<InstallPromptEvent | null>(null);
  const [appleBrowser, setAppleBrowser] = useState<AppleBrowser | null>(null);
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

    const currentAppleBrowser = appleMobileBrowser();
    if (currentAppleBrowser) {
      setAppleBrowser(currentAppleBrowser);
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
        <b>Add Giv’er website to Home Screen</b>
        {appleBrowser === "chrome" ? (
          <p className="small muted">In Chrome, tap Share beside the address bar, then Add to Home Screen. If it’s missing, update Chrome and iPadOS or iOS (16.4 or later), or use Safari.</p>
        ) : appleBrowser === "safari" ? (
          <p className="small muted">In Safari, tap Share, then Add to Home Screen. Turn on Open as Web App if shown.</p>
        ) : appleBrowser ? (
          <p className="small muted">Look for Add to Home Screen in the Share menu. If it’s missing, open joingiver.ca directly in Safari or an updated Chrome.</p>
        ) : (
          <p className="small muted">Install the Giv’er website to open it as a web app from your Home Screen.</p>
        )}
        <p className="small"><a href="/support#install">Website or native TestFlight app? Installation help.</a></p>
      </div>
      <div className="row">
        {!appleBrowser ? (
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
