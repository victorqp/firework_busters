import { insideRing, type Pt } from "../shared/places.ts";
import { points, type World } from "./world.ts";

const SERVICE = "https://api.pdok.nl/bzk/locatieserver/search/v3_1/suggest";

/** Address box with suggestions from the national address service, limited to the region. */
export function addressBox(input: HTMLInputElement, list: HTMLElement, world: World, pick: (at: Pt | null) => void) {
  const rings = world.outline.map((r) => points(r));
  let timer = 0, latest = 0;
  const show = (items: HTMLElement[]) => { list.replaceChildren(...items); list.hidden = !items.length; };
  const note = (text: string) => show([Object.assign(document.createElement("div"), { textContent: text })]);

  async function search(text: string) {
    const turn = ++latest;
    const query = new URLSearchParams({ q: text, rows: "50", fq: "type:(adres OR weg)", fl: "weergavenaam,centroide_rd",
      lon: String(world.center[0]), lat: String(world.center[1]) });
    try {
      const res = await fetch(`${SERVICE}?${query}`);
      if (!res.ok) throw new Error(String(res.status));
      const docs: { weergavenaam: string; centroide_rd: string }[] = (await res.json()).response.docs;
      if (turn !== latest) return; // a newer search is on its way
      const found = docs.map((d) => {
        const [x, y] = d.centroide_rd.slice(6, -1).split(" ").map(Number);
        return { name: d.weergavenaam, at: [x - world.origin[0], y - world.origin[1]] as Pt };
      }).filter((d) => rings.some((r) => insideRing(d.at, r))).slice(0, 5);
      if (!found.length) return note(`No match in ${world.shortName}`);
      show(found.map((d) => {
        const b = Object.assign(document.createElement("button"), { type: "button", textContent: d.name });
        b.onclick = () => { input.value = d.name; input.blur(); show([]); pick(d.at); };
        return b;
      }));
    } catch {
      if (turn === latest) note("Address search is not available right now");
    }
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    latest++;
    pick(null);
    const text = input.value.trim();
    if (text.length < 2) return show([]);
    timer = window.setTimeout(search, 250, text);
  });
  input.addEventListener("keydown", (e) => { if (e.key !== "Enter") return;
    e.preventDefault(); // choosing an address must not start the game
    list.querySelector("button")?.click(); });
}
