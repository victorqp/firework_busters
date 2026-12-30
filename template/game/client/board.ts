import { addGame, ranking, type Score } from "../shared/scores.ts";
import { playerKey } from "./online.ts";
import { $, choice, settings } from "./ui.ts";

const KEY = "firework-busters.scores";

/** Scores of this device. Once games run on a server, only these two functions change. */
export function loadScores(): Score[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((s) => typeof s?.name === "string" && Number.isFinite(s.games) && Number.isFinite(s.money)) : [];
  } catch {
    return [];
  }
}
export function finishGame(money: number) {
  try { localStorage.setItem(KEY, JSON.stringify(addGame(loadScores(), settings.name, money))); } catch { /* private mode: not kept */ }
}

/** Open the leaderboard: of everybody when the server can be reached, otherwise of this device. */
export async function openBoard(region: string) {
  $("board").hidden = false;
  const pick = async (which: string) => {
    if (which === "device") return show(loadScores(), "Rounds you played solo on this device.");
    try {
      const res = await fetch(`./api/scores?region=${region}`, { headers: { "x-player": playerKey() } });
      if (!res.ok) throw new Error();
      show(await res.json(), "Everybody who played online.");
    } catch {
      show([], "The online scores cannot be reached right now.");
    }
  };
  choice("which-scores", "online", (v) => { void pick(v); });
  await pick("online");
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
