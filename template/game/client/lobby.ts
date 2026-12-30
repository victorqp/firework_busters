import type { Role, Vec } from "../shared/rules.ts";
import type { Waiting } from "./online.ts";
import { $ } from "./ui.ts";

/** The page where friends gather before the first round of a private room. The first in the list may start. */
export function gather(people: Waiting[], start: () => void, share: () => Promise<string>, side: (role: Role) => void) {
  const host = people[0], mine = host.me, note = $("lobby-note");
  $("lobby").hidden = false;
  $("lobby-title").textContent = mine ? "Your room" : `${host.name}'s room`;
  $("lobby-people").replaceChildren(...people.map((p, i) => {
    const li = document.createElement("li");
    if (p.me) li.className = "me";
    li.innerHTML = `<span class="tag ${p.role}"></span><b></b><small></small>`;
    li.querySelector("b")!.textContent = p.name;
    li.querySelector("small")!.textContent = `${p.role === "patrol" ? "Patrol" : "Rascal"}${i ? "" : ", opened the room"}`;
    if (p.me) {
      const swap = Object.assign(document.createElement("button"), { type: "button", className: "swap", textContent: p.role === "patrol" ? "Be a rascal" : "Join patrol" });
      swap.onclick = () => side(p.role === "patrol" ? "rascal" : "patrol");
      li.append(swap);
    }
    return li;
  }));
  note.textContent = !mine ? `${host.name} starts the game when everybody is here` : people.length > 1 ? "Friends on the same team see each other on the map. Bots take the empty places" : "Send your friends the link. They appear here when they join";
  $("lobby-start").hidden = !mine;
  $("lobby-start").onclick = () => { ($("lobby-start") as HTMLButtonElement).disabled = true; start(); };
  ($("lobby-start") as HTMLButtonElement).disabled = false;
  $("lobby-invite").onclick = () => { void share().then((text) => { if (text) note.textContent = text; }); };
}

interface Lobby { region: string; room: string; role: Role; wish: Vec | null }
const KEY = "firework-busters.lobby", KEEP = 30 * 60 * 1000;
/** Remember the room while waiting, or forget it. */
export function keepLobby(l: Lobby | null) {
  try { if (l) localStorage.setItem(KEY, JSON.stringify({ ...l, saved: Date.now() })); else localStorage.removeItem(KEY); } catch { /* private mode */ }
}
export function loadLobby(region: string): Lobby | null {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return l && l.region === region && Date.now() - l.saved < KEEP && /^[a-z0-9]{4,8}$/.test(l.room) && (l.role === "patrol" || l.role === "rascal") ? l : null;
  } catch { return null; }
}
