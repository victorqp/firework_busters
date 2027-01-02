# Making a region

A region is one JSON file in `regions/`. `template/pipeline/make.py` does everything else.

| Setting | Meaning |
|---|---|
| `id` | Lower-case letters, digits and dashes. Also the name of the file and of `?region=` |
| `name`, `shortName` | Shown in the game. The short one appears in "Thank you for protecting …!" |
| `area` | Which part of the map, see below |
| `bufferMeters` | Optional extra margin around the area |
| `cityAdapter` | `"eindhoven"`, `"delft"`, `"the-hague"` or `"amsterdam"` adds the data of that city. Leave it out elsewhere |
| `waterLevel` | Optional level of the canals in metres NAP, as kept by the water board (Amsterdam −0.40). Without it the pipeline estimates how far the water lies below the street |
| `landmarks` | Optional special buildings, see below |

## Areas

- `{ "type": "radius", "address": "Kanaalstraat 100, Utrecht", "radiusMeters": 350 }`
- `{ "type": "radius", "center": [5.4097, 51.4449], "radiusMeters": 350 }` (longitude, latitude)
- `{ "type": "buurten", "codes": ["BU07726330"] }` for whole neighbourhoods, by their CBS code

Between 0.6 and 5 km² (a radius of 450 to 1,250 m) plays best. A round takes place within 260 m of a
starting point and launch spots lie 70 to 140 m from the dealer, so in less than 0.6 km² they are closer
together and come back more often; the check allows for that. These numbers were measured by playing on
cut-outs of 0.2 to 4.5 km² of three maps. If you change `zoneRadius`, `spotAway` or `escapeRadius` in
`config.ts`, the best size changes along with them.

## The check

`make.py` ends with a check of the new map. You can run it at any time:

```sh
npm run check                 # all maps
npm run check -- my-street    # one map
```

It walks every path and plays dozens of rounds by itself, and complains about, among other things:

- trees, bushes, lamps or fences in the way, things in the water or inside buildings, blocked paths
- parked cars on top of each other or in a wall
- dealers and launch spots outside the area or out of reach, or the same spot twice
- rounds without a chase, being caught without a fair warning, a team that always loses
- missing heights, a map or game that got too large

A few faults are allowed, because the data has some. The numbers in brackets are metres from the
middle of the region. If only a street or two is wrong, a slightly different `area` often helps.

When Cloudflare builds the game, the tests and this check run as well. If something fails, the new
version does not go online and the old one stays. `npm run ready` does the same on your computer.

Cloudflare stops a build after 20 minutes, too short to play dozens of rounds on several maps. So a map
that passes on your computer is noted in `data/regions/checked.json`; commit that file too. Cloudflare
then only repeats the quick checks, unless the map or the program changed since.

## Several regions

Every map in `data/regions` appears in the list on the start screen; `defaultRegion` in `config.ts`
comes first. Nicknames, PINs and the leaderboard are shared by all of them.

## Real wall colours

With a free [Mapillary](https://www.mapillary.com/dashboard/developers) token, the pipeline
looks up street photos of every building and takes the wall colours from them. Copy
`.env.example` to `.env`, fill in the token and run `make.py` again. Photos are only used while
it runs. Small cut-outs of walls stay in `data/raw/`, which is not committed.

Rows of houses usually share one look. You can note it by hand in
`regions/<id>.looks.json`, as was done for Meerhoven: `styles` describes the looks, `rows` names
one house of each row by its BAG number, and `houses` lists exceptions.

Please do not use Google Street View or other sources that forbid taking data from their images.

`python template/pipeline/recolour.py regions/<id>.json` applies a change to the looks in seconds, without
building the map again. Brick from before 1950 is cleared of the blue and green cast that street photos
have in narrow streets; light stone may need a note by hand, see `regions/amsterdam.looks.json`.

## Photo materials

Brick, roof tiles, paving, grass and bark come from [ambientCG](https://ambientcg.com) (CC0 1.0) and are the same
for every region; the results are in `template/game/client/photos`. A new region needs nothing here. Only to change
the materials, run `python template/pipeline/materials.py <folder for the downloads>`.

## Fronts from photos

Without further work the program designs the fronts of the houses itself, with the right size, age and colours. To copy
real ones, `python template/pipeline/fronts.py regions/<id>.json` collects pictures of whole rows from Mapillary (with
`ends` for the corner houses and `shops` for shops). They stay on your computer and are only for measuring by eye.
What you read goes into `regions/<id>.looks.json`:

`python template/pipeline/elevations.py regions/<id>.json "<street>" <folder>` puts photos together into one straight picture of a
whole row, to scale, with the numbers of the houses below it. Read every house from it: in a row they alternate more often than not.

- `layouts`: a name with the `width` of a front and its `parts`, each `[kind, x, y, width, height, more]` in metres from
  the lower left. Kinds are window, frenchwindow, box, door, panel, slit, balcony, shutter, garage, porch, canopy and landing;
  `more` is the number of panes, or the colour of a panel. `["recess", x, 0, width, height, depth in cm]` lets a door stand back a
  little, `["aside", 0, y, 0, height, panes]` puts windows in the side of a surveyed hollow, and `["sidedoor", 0, 0, 0, 0]` says
  that the front door is not in the front.
- `fronts`: which building, by its number in the national register, has which layout.
- `headings`: which way a front looks, in degrees from north, where the program chose the wrong wall. Photos taken from a lane
  behind the gardens show sheds, gates and wire fences: that is not the front.
- `styles` and `houses`: colours and materials, and which building has which.

`python template/pipeline/recolour.py regions/<id>.json` puts changes on a finished map within seconds.

`python template/pipeline/coverage.py regions/<id>.json` lists per street how many fronts came from photos and where photos were
left unused. One total for a whole map hides a neighbourhood where nothing was done.

## Large buildings wall by wall

Shops, schools and blocks of flats have more than one front. `regions/<id>.faces.json` holds, per building, lines along the ground from
left to right as seen from outside, in metres from the origin of the region, and what is on the wall above each line: windows, shop
windows far back between piers, bands, balconies, signs, sun blinds. The kinds are listed in `template/game/client/faces.ts`. A wall with a
line of its own gets nothing that the program makes up.

## Gables of listed houses

`python template/pipeline/monuments.py regions/<id>.json` asks the national register of listed buildings what it says about the fronts
of old houses. `build.py` and `recolour.py` then draw a stepped, neck, bell, spout or pointed gable or a cornice where the register
tells of one. Houses that are not listed keep the shape that was measured.

## What decides what

Place, size and shape of everything that stands still come from measured data, never from street photos: the national 3D
model, the topographic map, the aerial photo and the laser scan, which check each other. Street photos only give the looks:
material, colour, the kind of windows and doors. A photo from before a house was finished shows a building site, so it is
left out. Where no photo shows a house, its front is designed to suit its age and size.

- `gardens.py` draws a fence where the laser scan sees something as high as a person along the edge of a garden (the edges come
  from the land register), with an open gate in it, and the flat roofs of carports and verandas that no register has.
- `gates.py` opens the fences around sports grounds, school yards and the like, so that one can get in.
- `heights.py` takes the newest laser scan (AHN5, 2023 to 2025) and the one before where that is missing.
- `measured.py` gives trees, hedges and high garden walls the height the laser saw, within reason of what the city notes.
- `hollows.py` compares the outline of a house from above with the one at the ground. Where the second is smaller and there are
  rooms above, the ground floor stands back there, with the front door in it; `mirrored.py` then turns round fronts that were
  read from a photo of the neighbour. Not for houses from before 1930, whose two outlines differ for other reasons.
- `passages.py` opens ways that run through a building.
- `yards.py` looks in the near infrared aerial photo for what is green in front gardens, and in the laser scan for hedges.
- `agree.py` compares the use of a building in the register of addresses with OpenStreetMap. The register calls child care,
  church halls and restaurants all "meeting", so a front without a name needs a second source. A shop that is noted on an
  empty spot or on a home moves to its registered address.

## Ground, green and street furniture

What a surface is made of comes from the national map, and where that is silent from its colour in the national aerial
photo (`surfaces.py`). The registers of a city add what it has: grass that is mown or left to grow, the kind of bench
and bin, the height of lamps, and playgrounds. Everything that is missing gets an ordinary shape.

## Places that are missing

A shop or club that OpenStreetMap does not have yet gets its front and name with `places` in the region file, next to
`landmarks`: a list of `{ "lonlat": [5.40, 51.43], "tags": { "name": "...", "leisure": "sports_centre" } }`, with the tags
OpenStreetMap would give it. Sports grounds come from OpenStreetMap by themselves, with the lines and goals of the game.

## Carports between garages

The register of buildings has garages but not the roof between two of them, so a row of garages looks like a row of holes.
List the garages you have seen in a photo under `garages` in the looks file: `{ "<building id>": null }` for one door in
the middle, or the left edges of the doors in metres, `[0.75, 4.6]`. Where the laser scan then finds a level roof between two
of them, the map gets a carport of that depth and height with a fence and a gate behind it.

## The map against its sources

`python template/pipeline/audit.py regions/<id>.json` holds a finished map against the data it was made from: slopes of paths and hills
against the measured heights, roads against OpenStreetMap, carports against the laser scan, sheds against the houses they belong to,
gables against the register, front doors against the back gardens, hollows below the first floor against the two outlines, play equipment against the register of the city, and large roofs without posts. `npm run check` runs it
as well on a computer that has the sources; every place it finds is in `data/raw/<id>/audit.json`.

## Landmarks

`"kind": "name"` only shows a name on the map and in the street. Give `osm` if OpenStreetMap spells the
name differently, or `lonlat` for a fixed place; see `regions/delft.json`.

Special models: `"kind"` is `ring-bridge`, `printed-concrete`, `mirror`, `vaults` (a hall under a row of vaults), `stand` (seats under a
roof that curls over them) or `loose` (signs, flags and kiosks, drawn with the parts of `faces.ts`); see `regions/meerhoven.json` for an
example of each. Positions are in the Dutch grid (EPSG:28992). New kinds go into
`template/game/client/landmarks.ts`.

## Another city's data

`template/pipeline/cities.py` has one short function per city that brings its trees, planting or street
furniture into the form `build.py` reads. Add yours to `ADAPTERS`. The national map fills in whatever
is missing. Look up the licence of every data set on [data.overheid.nl](https://data.overheid.nl/) first
and name the city in `data/regions/LICENSE.md` and on the Credits page (`data-city` in `index.html`).

## Old city centres

Canals between quays, houseboats at their berths, bridges with railings, tall churches, old houses with sash windows and shops with
their names are recognised from the data; there is nothing to set. A centre of about 5 km² takes some 20
minutes to build and needs about 4 GB of memory.

With `--photos` at the end of the command, `commons.py` lists free photos on Wikimedia Commons near each building, with their licences, to look at
when you check or refine a model. The photos are not part of the map.

## Outside the Netherlands

The pipeline relies on Dutch sources: 3DBAG, BGT, BAG, AHN and the national aerial photo. The game
itself only needs the finished `world.json.gz`, so another pipeline could make one for elsewhere.
