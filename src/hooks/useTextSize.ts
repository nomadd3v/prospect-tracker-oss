import { useState, useEffect } from "react";

// Large-text mode for reps with weaker eyesight (e.g. a tablet in the field).
// Tailwind sizes are rem-based, so scaling the root font size scales the UI.
const KEY = "bb-text-size";

// Apply saved size immediately before React renders (avoids a resize flash)
const saved = localStorage.getItem(KEY);
if (saved) document.documentElement.setAttribute("data-text-size", saved);

export type TextSize = "normal" | "large";

export function useTextSize() {
  const [textSize, setTextSize] = useState<TextSize>(
    () => (localStorage.getItem(KEY) as TextSize) || "normal",
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-text-size", textSize);
    localStorage.setItem(KEY, textSize);
  }, [textSize]);

  function toggleTextSize() {
    setTextSize((s) => (s === "large" ? "normal" : "large"));
  }

  return { textSize, toggleTextSize };
}
