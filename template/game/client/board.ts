import { addGame, ranking, type Score, type SoloRound } from "../shared/scores.ts";
import { playerKey } from "./online.ts";
import { $, choice, settings } from "./ui.ts";

const KEY = "firework-busters.scores";

const WAITING = "firework-busters.unsent";
type Unsent = SoloRound & { region: string };

function stored<T>(key: string): T[] {
  try { const list = JSON.parse(localStorage.getItem(key) ?? "[]"); return Array.isArray(list) ? list : []; } catch { return []; }
}
const store = (key: string, list: unknown[]) => { try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* private mode: not kept */ } };

/** Solo scores of this device, for when the server cannot be reached. */
export const loadScores = (): Score[] => stored<Score>(KEY).filter((s) => typeof s?.name === "string" && Number.isFinite(s.games) && Number.isFinite(s.money));

/** A solo round is over: keep it here and add it to the public solo ranking. */
export function finishGame(region: string, money: number) {
  store(KEY, addGame(loadScores(), settings.name, money));
  const round: Unsent = { region, id: crypto.getRandomValues(new Uint32Array(4)).join("-"), key: playerKey(), name: settings.name, money: Math.max(0, Math.round(money)) };
  store(WAITING, [...stored<Unsent>(WAITING), round].slice(-20));
  void sendScores();
}

let sending: Promise<void> = Promise.resolve();
/** Send the solo rounds the server has not got yet. What fails now is tried again at the next visit. */
export function sendScores(): Promise<void> {
  // One after the other, so that a round finished during an earlier attempt gets its own turn.
  return (sending = sending.then(async () => {
    for (const { region, ...round } of stored<Unsent>(WAITING)) {
      const res = await fetch(`./api/solo?region=${region}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(round), keepalive: true });
      if (!res.ok && res.status !== 400) break;
      store(WAITING, stored<Unsent>(WAITING).filter((r) => r.id !== round.id));
    }
  }).catch(() => { /* no connection */ }));
}

/** Open the leaderboard, with one ranking for online and one for solo rounds. */
export async function openBoard(region: string, first: "online" | "solo" = "online") {
  $("board").hidden = false;
  let latest = "";
  const pick = async (which: string) => {
    latest = which;
    const solo = which === "solo";
    try {
      if (solo) await sendScores();
      const res = await fetch(`./api/scores?region=${region}&kind=${which}`, { headers: { "x-player": playerKey() } });
      if (!res.ok) throw new Error();
      const list = await res.json();
      if (latest === which) show(list, solo ? "Everybody who played solo against the computer." : "Everybody who played online.");
    } catch {
      if (latest === which) show(solo ? loadScores() : [], solo ? "The ranking cannot be reached right now. These are the rounds on this device." : "The online scores cannot be reached right now.");
    }
  };
  choice("which-scores", first, (v) => { void pick(v); });
  await pick(first);
}

function show(scores: (Score & { me?: boolean })[], note: string) {
  const mine = scores.find((s) => s.me)?.name, rows = ranking(scores), body = $("scores");
  $("scores-note").textContent = note;
  body.replaceChildren(...rows.slice(0, 50).map((r) => {
    const tr = document.createElement("tr");
    if ("me" in r ? r.me : r.name.toLowerCase() === (mine ?? settings.name).toLowerCase()) tr.className = "me";
    for (const text of [String(r.place), r.name, String(r.games), `€ ${r.money.toLocaleString("en")}`]) tr.append(Object.assign(document.createElement("td"), { textContent: text }));
    if (r.place <= 3) (tr.firstChild as HTMLElement).className = `medal m${r.place}`;
    return tr;
  }));
  $("ranks").hidden = !rows.length;
  $("no-scores").hidden = Boolean(rows.length);
}
