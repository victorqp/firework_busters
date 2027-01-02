<p align="center">
  <img src="docs/banner.svg" alt="Firework Busters: fireworks over a canal in Amsterdam at night, while a patrol officer chases somebody with rockets along the water" width="100%">
</p>

<p align="center">
  <b>🎆 Light it. 🏃 Leg it. 🚨 Or catch them.</b><br>
  A multiplayer chase through a <b>real Dutch neighbourhood</b>, right in your browser.
</p>

<h3 align="center">
  👉 <a href="https://firework-busters.nlnewdev.workers.dev/">Play it now</a> 👈
</h3>

It is New Year's Eve and fireworks are banned. Not everybody got the memo.

| 🧨 You are a rascal | 👮 You are on patrol |
|---|---|
| Buy fireworks from a shady dealer | Mingle with the passers-by and watch |
| Sneak them to a secret spot | Spot who carries, lights or runs |
| Hold your nerve while the fuse burns | Sprint, grab, done |
| 💥 Boom! Everybody saw that. **Run!** | 🏆 *"Thank you for protecting Meerhoven!"* |

## ✨ What you get

- 🏘️ **Real streets.** Houses, trees, cycle paths, house numbers and street signs come from open data
- 🎄 **Proper New Year mood.** Fairy lights, trees in windows, the odd glowing reindeer
- 🚲 **A bike**, of course. This is the Netherlands. 35 km/h and no helmet
- 👯 **Up to 30 players** per room, with bots for the empty places
- 📱 **Phone or computer**, nothing to install
- 🕵️ **Fair play.** The server never tells you about an opponent you cannot see, except during a chase
- 💸 **Free to host** on Cloudflare

**Meerhoven, Eindhoven**: the Hovenring, and copper-clad houses in Grasrijk
![Meerhoven: the Hovenring by day, and a patrol officer chasing a rascal past houses with green copper at night](docs/scene-meerhoven.jpg)

**Amsterdam**: the Westerkerk, and the Prinsengracht
![Amsterdam: the Westerkerk by day, and a chase along the Prinsengracht under fireworks at night](docs/scene-amsterdam.jpg)

**Delft**: the Markt with the town hall, and a canal in the old town
![Delft: the market square with the town hall by day, and a chase along a canal at night](docs/scene-delft.jpg)

**The Hague**: the Hofvijver with the Binnenhof, and the Grote Kerk
![The Hague: the Hofvijver pond with the Binnenhof by day, and a chase past the Grote Kerk at night](docs/scene-the-hague.jpg)

<sub>Drawn by the game itself, no photos. To share: a [poster](docs/poster.png) (portrait) and a [wide picture](docs/social-preview.png).</sub>

> 🇳🇱 **Only the Netherlands, for now.** The game is made from Dutch open data: every building in 3D,
> a street map with single trees, lamps and hedges, and all addresses, free to use for everyone.
> Few countries publish this in such detail. Addresses elsewhere do not work.
> [What it would take](docs/REGIONS.md#outside-the-netherlands).

## 🌉 Example: Meerhoven, Eindhoven

The repository comes with a finished region to play and to learn from.

| | |
|---|---|
| 📍 Area | Six neighbourhoods, 5 km²: Grasrijk, Zandrijk, Waterrijk, Meerbos, Bosrijk and Meerrijk |
| 🏠 Buildings | 6,783, of which 4,110 with their real house number |
| 🎨 Looks | 3,700 buildings with the colours and materials seen in street photos, 1,600 of them with their own doors and windows |
| 🌳 Streets | 11,400 trees, 4,200 street lamps, 6,100 parked cars standing the way the real bays run, 228 corners with street signs |
| 🚲 Cycle paths | 274, all of them rideable, including the ramps up to the Hovenring |
| ⛰️ Ground | Hills, banks and ditches from the national height data, one value per 2 metres |
| 🪞 Landmarks | The Hovenring, a 3D-printed house and a house of mirrors |
| 📦 Download | 3.6 MB |

Its settings are in [`regions/meerhoven.json`](regions/meerhoven.json) and the looks of its houses
in [`regions/meerhoven.looks.json`](regions/meerhoven.looks.json). A second, much simpler example is
[`regions/utrecht-lombok.json`](regions/utrecht-lombok.json): an address and a radius, nothing else.
Open it with `?region=utrecht-lombok`.

### More regions to play

Choose one on the start screen:

| Region | What is special | Settings | Download |
|---|---|---|---|
| Meerhoven, Eindhoven | New neighbourhoods with parks and the Hovenring | [`meerhoven.json`](regions/meerhoven.json) | 3.6 MB |
| Lombok, Utrecht | The simplest example: one address and a radius | [`utrecht-lombok.json`](regions/utrecht-lombok.json) | 0.8 MB |
| Delft city centre | Canals between brick quays, old gables, two great churches | [`delft.json`](regions/delft.json) | 8.3 MB |
| Amsterdam city centre | The canal belt, 650 houseboats, 21 landmarks | [`amsterdam.json`](regions/amsterdam.json) | 9.8 MB |
| The Hague city centre | Squares, palaces, towers and 2,700 named shops and places | [`the-hague.json`](regions/the-hague.json) | 8.8 MB |

## 🚀 Try it on your own computer

You need [Node.js](https://nodejs.org/) 22.7 or newer.

```sh
git clone https://github.com/victorqp/firework_busters.git
cd firework_busters
npm install
npm start
```

Open <http://localhost:5173>. This version has a tool to look around: in a solo round, open the map, tap a
spot and choose **Dive in**. The version you put online does not have it. Other devices in your network can join at the address of your
computer. No account is needed for this.

## 🗺️ Make it for your own neighbourhood

You also need Python 3.11 or newer.

```sh
python3 -m venv .venv
.venv/bin/pip install -r template/pipeline/requirements.txt
```

Describe the area in a file such as `regions/my-street.json`:

```json
{
  "id": "my-street",
  "name": "My Street, Utrecht",
  "shortName": "My Street",
  "area": { "type": "radius", "address": "Kanaalstraat 100, Utrecht", "radiusMeters": 350 }
}
```

Then make it, and go and wreck the peace in your own street:

```sh
.venv/bin/python template/pipeline/make.py regions/my-street.json
npm start
```

The first command also checks the result: blocked paths, unreachable places, unfair rounds and more.

Choose your neighbourhood on the start screen, or set `defaultRegion` in
[`config.ts`](template/game/shared/config.ts).

**How large should the area be?** With the rules as they are, between **0.6 and 5 km²**, which is a radius of 450 to 1,250 m:

| Area | Radius | How it plays |
|---|---|---|
| under 0.3 km² | under 300 m | Not recommended: smaller than the part of the map one round uses |
| 0.3 – 0.6 km² | 300 – 450 m | Works, but launch spots are closer together and come back more often (Lombok is one of these) |
| **0.6 – 5 km²** | **450 – 1,250 m** | **Recommended.** Every round can start somewhere else |
| over 5 km² | over 1,250 m | Rounds do not get better. In a dense city the download passes 10 MB and building needs more than 4 GB of memory |

A round always takes place within 260 m of its starting point, so a larger map brings more variety, not longer walks. Expect
0.6 MB per km² in a suburb and up to 1.8 MB in an old city centre.

See
[docs/REGIONS.md](docs/REGIONS.md) for other kinds of areas, landmarks and real wall colours.

## ☁️ Put it online

[docs/DEPLOY.md](docs/DEPLOY.md) explains step by step how to host the game for free on
Cloudflare, straight from your GitHub repository.

## 🔧 How it is put together

| Folder | What is in it |
|---|---|
| `template/pipeline` | Python: downloads open data and turns it into one small file per region |
| `template/game/shared` | Rules, bots, path finding and rooms. Knows nothing of screens or networks |
| `template/game/client` | The game in the browser, with [three.js](https://threejs.org/) |
| `template/game/server` | Cloudflare Worker: rooms, matchmaking and leaderboard |
| `regions` | One settings file per region |
| `data/regions` | The finished map files |
| `tools` | Tests and checks |

All numbers that matter for play, such as speeds, prices and distances, are in
[`config.ts`](template/game/shared/config.ts).

```sh
npm test            # rules, bots and rooms
npm run smoke       # plays through the whole game in a simulated browser
npm run balance     # lets the bots play each other and counts who wins
npm run people      # the same with simulated people: who wins, and how often everybody succeeds
```

## 💡 Good to know

- Building shapes are exact to about 5 cm. Decorations, cars and people are made up, and so are most windows
  and what grows in the gardens. In Meerhoven about half of the fronts were measured from street photos.
- The richer details of Eindhoven (tree species, hedges, long grass, benches) come from its city data. Other places
  use the national map, which has less of this.
- The looks of the houses in Meerhoven were noted by eye from street photos. Elsewhere the
  colours are sampled automatically or guessed from the age of the building.
- Real people live in these streets. If somebody asks you to change or remove their house, please do.
  For the Meerhoven version, [open an issue](https://github.com/victorqp/firework_busters/issues).

## 📜 Licences

The code is under the [MIT licence](LICENSE), © 2026 Victor Qiao. **The map data is not**: it
keeps the terms of its sources, among them ODbL and CC BY-SA. Read
[data/regions/LICENSE.md](data/regions/LICENSE.md) before you reuse it, and keep the Credits page
in the game. Software that ships with the game is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

This is a game about fictional people. It has no ties to any municipality, the police or the data
providers. Please leave real fireworks to the professionals. 🎇 **Gelukkig Nieuwjaar!**
