"use client";
import { useState } from "react";

export function ChristmasGreeting() {
  const [paused, setPaused] = useState(false);
  return (
    <div className="christmas-greeting" data-snow={paused ? "paused" : "falling"}>
      <div className="christmas-greeting-text">
        <span aria-hidden="true" className="christmas-tree">🎄</span>
        <strong>Merry Christmas from Giv’er!</strong>
        <span aria-hidden="true" className="christmas-tree">❄</span>
      </div>
      <button type="button" className="christmas-snow-toggle" aria-pressed={paused} onClick={() => setPaused(!paused)}>
        {paused ? "Resume snow" : "Pause snow"}
      </button>
    </div>
  );
}
