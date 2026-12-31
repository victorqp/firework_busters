export type Quality = "low" | "medium" | "high";
export interface Settings { name: string; quality: Quality; sound: boolean; music: boolean; look: number; /** Only how it looks for this player; everybody plays the same round. */ light: "night" | "day" }

const KEY = "firework-busters.settings";
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const isTouch = matchMedia("(pointer: coarse)").matches;

function read(): Settings {
  const base: Settings = { name: "", quality: isTouch ? "medium" : "high", sound: true, music: true, look: 1, light: "night" };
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

type Headline = [title: string, next: string, tone?: "good" | "bad" | "info", seconds?: number];
const waiting: Headline[] = [];
let showing = 0;
/**
 * What just happened, in large letters in the middle, and what to do now. For moments nobody should miss: one waits
 * for the other. Only what is `urgent` cuts in, and then whatever was waiting is out of date.
 */
export function headline(...message: Headline) { if (showing) { waiting.push(message); if (waiting.length > 2) waiting.shift(); } else present(message); }
export function urgent(...message: Headline) { waiting.length = 0; clearTimeout(showing); present(message); }
function present([title, next, tone = "info", seconds = 2.2]: Headline) {
  const el = $("headline");
  el.querySelector("b")!.textContent = title;
  el.querySelector("span")!.textContent = next;
  el.className = "";
  void el.offsetWidth; // start the animation again
  el.className = `on ${tone}`;
  showing = window.setTimeout(() => {
    // Whoever had no time to read it finds it on the left for a little longer.
    el.classList.add("away");
    say(`${title} ${next}`, 3.5);
    showing = 0;
    const later = waiting.shift(); if (later) present(later);
  }, seconds * 1000);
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

/** Every sheet that is longer than the screen shows that there is more, until its end has been reached. */
export function markLongSheets() {
  const all = [...document.querySelectorAll<HTMLElement>(".sheet section")];
  const look = (el: HTMLElement) => el.classList.toggle("more", el.scrollHeight - el.clientHeight - el.scrollTop > 28);
  for (const el of all) {
    el.addEventListener("scroll", () => look(el), { passive: true });
    if (el.parentElement) new MutationObserver(() => { if (!el.parentElement!.hidden) { el.scrollTop = 0; look(el); } }).observe(el.parentElement, { attributes: true, attributeFilter: ["hidden"] });
  }
  addEventListener("resize", () => all.forEach(look));
}
