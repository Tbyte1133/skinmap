# SkinMap

**Skin temperature on a 3D body, from your own data.** Place standard measurement sites, click your own probe positions or paint custom areas on a male or female body. Load a CSV or Excel file and play the trial back as a heat map. SkinMap also calculates mean skin temperature (ISO 9886 or Ramanathan) and exports a front-and-back figure for a paper or poster. Everything runs in the browser: no install, and no data leaves your computer.

**[Open the example heat trial →](https://tbyte1133.github.io/skinmap/?example)**

![SkinMap showing a simulated heat-stress trial on the male body, with ISO 9886 sites labelled, mean skin temperature in the corner and a playback timeline](docs/app.jpg)

## Why I built it

Thermal physiology studies produce skin temperature as a spreadsheet: one column per probe and one row per time point. That format is hard to read at a glance and harder to present. I wanted to see *where* on the body the heat was building during a trial, check that my mean skin temperature came from the right sites, and turn any moment of the trial into a clean figure.

## What it does

**Regions.** There are three ways to put temperature on the body, and they can be mixed:
- **Standard sites:** 26 preset locations (forehead, neck, chest, scapula, upper arm, forearm, hand, abdomen, lower back, thigh front and back, shin, calf, foot, both sides where they apply). There are one-click sets for the ISO 9886 8-site and Ramanathan 4-site layouts.
- **Click to place:** drop a point wherever your probe actually sat, then name it.
- **Paint a region:** brush over an area of skin (with an eraser) to make a named region of any shape.

Every region has a name and a value. The value is either typed in, or taken from a data column.

**Data.**
- Loads CSV, TSV and Excel `.xlsx` files, with one column per site and one row per time point.
- Finds the time column by itself. It understands numbers in s, min or h, and clock times like `09:58:30`, including runs past midnight.
- Matches columns to regions by name, including common synonyms (deltoid → upper arm, gastrocnemius → calf, shinbone → shin) and left/right.
- Columns with no region yet can be turned into standard sites in one click.

**Colour.** Two fills, switchable at any time:
- **Measured regions:** only measured skin is coloured, and the rest stays grey.
- **Smooth across skin:** values are interpolated between sites along the skin surface.

You set the range in °C (or fit it to the data) and choose a colour map: cool-to-hot diverging (default), blue-to-red, thermal or viridis.

**Playback.** Play, pause and scrub through the trial at 1× to 300× speed. The timeline doubles as a chart of mean skin temperature, so you can see the shape of the whole trial while you scrub.

**Mean skin temperature.**

| Formula | Weights |
|---|---|
| ISO 9886, 8-site | forehead 0.07, right scapula 0.175, left upper chest 0.175, right upper arm 0.07, left lower arm 0.07, left hand 0.05, right anterior thigh 0.19, left calf 0.20 |
| ISO 9886, 4-site | neck 0.28, right scapula 0.28, left hand 0.16, right shin 0.28 |
| Ramanathan (1964) | chest 0.3, upper arm 0.3, thigh 0.2, leg 0.2 |

Sites are assigned to each formula automatically and can be changed. The mean is shown only when every site has a value, so it never quietly averages fewer sites than the formula needs.

**Figure export.** Front and back views with every site labelled once, on the view that shows it best. The figure includes leader lines, values, the time point, mean skin temperature and a colour bar, as SVG (Arial, editable) or 3× PNG.

![Exported figure: front and back views with labelled sites, values and a colour bar](docs/figure.jpg)

## How it works

- **Bodies.** The two mannequins are built from scratch by [`tools/make_bodies.py`](tools/make_bodies.py). Each is a signed distance field (a smooth blend of ellipsoids and tapered capsules on a simple skeleton) turned into a mesh with marching cubes, then smoothed and reduced to 26,000 triangles. The same skeleton places the preset sites, so a site lands in the same anatomical spot on both bodies. There are no third-party models and no licensing questions.
- **Distances follow the skin.** Region extents and the smooth fill use distances measured *along the skin* (Dijkstra's algorithm over the mesh edges), not straight lines. Without that, colour from the inner arm would bleed onto the torso, and one thigh onto the other.
- **Smooth fill.** Inverse-distance weighting (power 2) on those skin distances. It is exact at each site, and a site with no value at a given time drops out rather than pulling the map towards zero. The legend and the exported figure both say it is interpolated.
- **Excel without a library.** [`src/core/xlsx.js`](src/core/xlsx.js) reads `.xlsx` directly. It reads the zip directory, inflates the XML parts with the browser's built-in `DecompressionStream`, and parses shared strings, inline strings, multiple sheets and time-formatted cells. That's about 150 lines with no dependency to keep patched.
- **Bodies switch with your regions.** Placed points and painted areas move to the other body by height-scaled nearest position. Standard sites move to their exact anatomical vertex.

## Tests

```
npm test
```

The tests cover CSV parsing (delimiters, quotes, decimal commas, BOM), clock times and midnight rollover, reading a real `.xlsx` made by openpyxl, column-name matching and sides, and that both bodies are a single connected surface with every preset site on it. They also check that skin distance from hand to thigh is much longer than the straight line, both colour fills (including a missing value dropping out), colour maps and ticks, the mean-skin-temperature weights against a hand calculation, and figure label spacing and escaping.

## Run it locally

SkinMap uses JavaScript modules, so serve the folder rather than opening the file directly:

```
npx serve .
```

To rebuild the bodies: `pip install numpy scikit-image trimesh fast-simplification rtree`, then `python tools/make_bodies.py`.

## Files

```
index.html, styles.css
src/app.js            UI, regions, data mapping, playback, export
src/viewer.js         three.js viewport, picking, markers, still renders
src/figure.js         SVG figure builder
src/bodies.js         generated male and female meshes + site positions
src/core/             data.js, xlsx.js, surface.js, colour.js, mst.js, body.js (no DOM, tested in Node)
tools/make_bodies.py  builds the bodies
examples/heat-trial.csv  simulated 65-minute heat trial (rest, walk, recovery)
vendor/three/         three.js r170 (MIT)
```

## Limits worth knowing

- The smooth fill is a visual interpolation, not a thermal model. Only the sites themselves are measured.
- The mannequins are generic. Site positions follow common placement guidance, but they will not match a specific participant's anatomy.
- The example data is simulated, so its values are illustrative rather than measured.

## How this was built

I designed and built SkinMap with Claude as a pair programmer. The requirements came from my own thermal physiology work: which sites, which formulas, and what a figure needs to show. The tests pin the science-critical parts (weights, distances, missing data) so the AI-written code stays honest.

## Also by me

[GelFig](https://github.com/tbyte1133/gelfig): gel image to a sized, quantified, labelled figure. [MethodFig](https://github.com/tbyte1133/methodfig): methods text to an editable step-by-step schematic.

MIT licence. three.js is MIT licensed (see `vendor/three/LICENSE`).
