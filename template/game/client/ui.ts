export type Quality = "low" | "medium" | "high";
export interface Settings { name: string; quality: Quality; sound: boolean; look: number }

const KEY = "firework-busters.settings";
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const isTouch = matchMedia("(pointer: coarse)").matches;

function read(): Settings {
  const base: Settings = { name: "", quality: isTouch ? "medium" : "high", sound: true, look: 1 };
  try { return { ...base, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return base; }
}
export const settings = read();
export function saveSettings(change: Partial<Settings>) {
  Object.assign(settings, change);
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode: only for this visit */ }
}

export { cleanName } from "../shared/protocol.ts";

/** A light tick under the thumb on phones that support it. */
export const buzz = (ms = 12) => { navigator.vibrate?.(ms); };
addEventListener("pointerdown", (e) => { if ((e.target as Element | null)?.closest?.("button, .mode")) buzz(); });

/** Fill the screen and keep it on while playing. Browsers may refuse; the game works without. */
export function immerse() {
  if (isTouch && !document.fullscreenElement) document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
  const wake = () => { (navigator as any).wakeLock?.request("screen").catch(() => {}); };
  wake();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
}

/** Buttons of which one is active. */
export function choice(id: string, value: string, pick: (v: string) => void) {
  const all = [...$(id).querySelectorAll<HTMLButtonElement>("button")];
  const show = (v: string) => all.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === v)));
  for (const b of all) b.onclick = () => { show(b.dataset.v!); pick(b.dataset.v!); };
  show(value);
  return show;
}

let timer = 0;
export function say(text: string, seconds = 5) {
  const el = $("hint");
  el.textContent = text;
  el.classList.add("on");
  clearTimeout(timer);
  timer = window.setTimeout(() => el.classList.remove("on"), seconds * 1000);
}

let big = 0;
/** What just happened, in large letters, and what to do now. For moments nobody should miss. */
export function headline(title: string, next: string, tone: "good" | "bad" | "info" = "info", seconds = 4) {
  const el = $("headline");
  el.querySelector("b")!.textContent = title;
  el.querySelector("span")!.textContent = next;
  el.className = "";
  void el.offsetWidth; // start the animation again
  el.className = `on ${tone}`;
  clearTimeout(big);
  big = window.setTimeout(() => el.classList.remove("on"), seconds * 1000);
}

const sheets = () => [...document.querySelectorAll<HTMLElement>(".sheet:not([hidden])")].sort((a, b) => Number(getComputedStyle(b).zIndex) - Number(getComputedStyle(a).zIndex));
export const sheetOpen = () => sheets().length > 0;
/** Close the sheet on top. Returns false when there was none. */
export function closeTop(): boolean {
  const top = sheets()[0];
  if (!top) return false;
  if (top.id === "results") return true; // a finished round only goes on with its own button
  top.hidden = true;
  top.dispatchEvent(new Event("closed"));
  return true;
}
for (const b of document.querySelectorAll<HTMLElement>("[data-open]")) b.onclick = () => { $(b.dataset.open!).hidden = false; };
for (const b of document.querySelectorAll<HTMLElement>("[data-close]")) b.onclick = () => { closeTop(); };
// A tap beside a sheet closes it, but only when the finger also went down there. Otherwise the end of the
// very tap that opened the sheet would close it again.
let pressed: EventTarget | null = null;
addEventListener("pointerdown", (e) => { pressed = e.target; }, true);
for (const s of document.querySelectorAll<HTMLElement>(".sheet")) s.addEventListener("click", (e) => { if (e.target === s && pressed === s && s.id !== "lobby") closeTop(); }); // leaving a room takes more than a stray tap

/**
 * Let the phone's back button go one step back inside the game instead of leaving the page.
 * `back` returns false when there is nothing left to close, and then the page may be left.
 */
export function catchBack(back: () => boolean) {
  const arm = () => history.pushState({ game: true }, "");
  arm();
  addEventListener("popstate", () => { if (back()) arm(); else history.back(); });
}
