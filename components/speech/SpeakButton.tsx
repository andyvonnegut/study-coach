"use client";

import { useSyncExternalStore } from "react";
import { setSpeaking, speaking, subscribe, type Speaking } from "@/lib/speech/device";

const muted = (): Speaking => "off"; // on the server, and until the device's setting has been read

/**
 * Mute or Speak. On Speak, what the tutor writes is read aloud in the device's
 * own voice. Every one of these buttons shows the same setting, and the
 * setting is remembered on the device. Not shown where the browser cannot speak.
 */
export function SpeakButton({ className = "" }: { className?: string }) {
  const state = useSyncExternalStore(subscribe, speaking, muted);
  if (state === "none") return null;
  const on = state === "on";
  return (
    <button type="button" aria-pressed={on} onClick={() => setSpeaking(!on)}
      title={on ? "The tutor is read aloud. Press to mute." : "Muted. Press to hear the tutor read aloud."}
      className={`shrink-0 rounded-lg border px-2.5 py-1 text-sm font-medium normal-case tracking-normal ${on ? "border-indigo-300 bg-indigo-50 text-indigo-900" : "border-stone-300 bg-white text-stone-600"} ${className}`}>
      <span aria-hidden>{on ? "🔊" : "🔇"}</span> {on ? "Speak" : "Mute"}
    </button>
  );
}
