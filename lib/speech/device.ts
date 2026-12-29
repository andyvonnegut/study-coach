import { sentences, spoken } from "@/lib/speech/say";
import { PITCH, pickVoice, RATE } from "@/lib/speech/voice";

/**
 * The device's own voice (the browser's speech, nothing sent anywhere), and
 * whether the student has it on. One setting for the whole app, kept on the
 * device. Starts muted.
 */

const KEY = "study-coach.speak";
export type Speaking = "on" | "off" | "none"; // "none": this browser cannot speak

const listeners = new Set<() => void>();
let on: boolean | null = null; // not read from the device yet
let primed = false;
let quietUntil = 0; // just after stopping, a browser can swallow what is said next
let waiting: SpeechSynthesisUtterance[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function synth(): SpeechSynthesis | null {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined" ? window.speechSynthesis : null;
}

function isOn(): boolean {
  if (on === null) {
    try {
      on = window.localStorage.getItem(KEY) === "on";
    } catch {
      on = false;
    }
  }
  return on;
}

export function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    synth()?.getVoices(); // some browsers only start loading their voices when asked
    window.addEventListener("pagehide", stop);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("pagehide", stop);
  };
}

export function speaking(): Speaking {
  return synth() ? (isOn() ? "on" : "off") : "none";
}

export function setSpeaking(next: boolean) {
  on = next;
  try {
    window.localStorage.setItem(KEY, next ? "on" : "off");
  } catch {
    // private browsing: the choice lasts until the page is closed
  }
  if (next) prime();
  else stop();
  listeners.forEach((l) => l());
}

/** Stop talking at once and forget anything queued. */
export function stop() {
  const s = synth();
  if (timer !== null) clearTimeout(timer);
  timer = null;
  waiting = [];
  if (s && (s.speaking || s.pending)) {
    s.cancel();
    quietUntil = Date.now() + 80;
  }
}

/**
 * Call from a click or tap before anything is read aloud. Phones only let a
 * page speak once the student has touched it, and this is that first time.
 */
export function prime() {
  const s = synth();
  if (!s || primed || !isOn()) return;
  primed = true;
  const silent = new SpeechSynthesisUtterance("");
  silent.volume = 0;
  s.speak(silent);
}

function release() {
  timer = null;
  const s = synth();
  for (const u of waiting.splice(0)) s?.speak(u);
}

/** Read the tutor's words aloud, one sentence at a time, if the student has the voice on. */
export function say(text: string) {
  const s = synth();
  if (!s || !isOn()) return;
  const voice = pickVoice(s.getVoices());
  for (const sentence of sentences(text)) {
    const words = spoken(sentence);
    if (!/[\p{L}\p{N}]/u.test(words)) continue;
    const u = new SpeechSynthesisUtterance(words);
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? "en-US";
    u.rate = RATE;
    u.pitch = PITCH;
    if (timer !== null || Date.now() < quietUntil) {
      waiting.push(u);
      timer ??= setTimeout(release, Math.max(0, quietUntil - Date.now()));
    } else {
      s.speak(u);
    }
  }
}
