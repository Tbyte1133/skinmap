# SkinMap

Map skin temperature onto a 3D male or female body. Place standard measurement sites, click your own probe positions or paint custom areas, then load a CSV or Excel file and play the trial back as a heat map. SkinMap also calculates mean skin temperature (ISO 9886 or Ramanathan) and exports a front-and-back figure. Runs in your browser, and your data stays on your computer.

**[Open SkinMap with the example heat trial →](https://tbyte1133.github.io/skinmap/?example)**

![SkinMap showing a simulated heat-stress trial on the male body, with ISO 9886 sites labelled, mean skin temperature in the corner and a playback timeline](docs/app.jpg)

## About

I built SkinMap for thermal physiology work. Skin temperature comes out of a trial as a spreadsheet, one column per probe, and it is hard to see *where* on the body heat builds up or to present it clearly. SkinMap puts the numbers back on the body, checks the mean skin temperature against the formula you report, and turns any moment of the trial into a figure.

## Before you start

- **Data file:** CSV, TSV or Excel `.xlsx`, with one column per site and one row per time point. A time column is optional. See *Data file format* below.
- **Site names:** column headers like `Chest L`, `Upper arm R` or `Calf (left)` are matched to body sites by name. Common synonyms work, such as deltoid, gastrocnemius, shinbone, instep and lumbar.
- **Browser:** any current Chrome, Edge, Firefox or Safari with WebGL. Open it from GitHub Pages or a local server. It won't run if you double-click `index.html`.

## Procedure 1: Map a trial from a data file

1. Choose **Male** or **Female** in the top bar.
2. Under **Regions**, click **Add standard sites**. Click **ISO 9886, 8 sites** or **Ramanathan, 4 sites** to tick a standard layout, or tick sites one by one. Then click **Add selected sites**.
3. Under **Data**, click **Load CSV or Excel**. For a workbook with several sheets, pick the sheet.
4. Check **Time column** and **Unit**. Clock times (`09:58:30`) are read as elapsed time, including across midnight.
5. Read the match summary. Every data column should be matched to a region. If some aren't, click **Add sites for unmatched columns**, or select a region and choose its column from the list.
6. Under **Colour**, set **Min °C** and **Max °C** for your figure, or click **Fit to data**. Keep the same range across figures you want to compare.
7. Press play, or Space, to run the trial. Drag the timeline to scrub. The curve on the timeline is the mean skin temperature, or the average of the mapped sites if no formula is selected.

## Procedure 2: Place your own sites

1. **To place a probe:** click **Click to place**, click the body where the probe sat, then type its name. Choose its size (2–20 cm) in the region's row.
2. **To paint an area:** click **Paint a region**, set **Brush size**, and drag over the skin. Tick **Erase instead of paint** to remove skin. Right-drag turns the body while painting.
3. **To set a value by hand:** select the region and type a value in °C. Use this when you have one value per site and no data file.
4. Press **Esc** to return to turning the body.

## Procedure 3: Handle skin with no data

Choose how unmeasured skin looks, so every figure reads the same way:

1. **Measured regions** colours only the sites themselves. **Smooth across skin** spreads values along the skin between sites.
2. In smooth mode, **Spread colour** limits how far values spread (whole body, 30, 20 or 10 cm from a site). Skin beyond the limit counts as unmeasured.
3. **Skin with no data**: **Grey** keeps the body shape visible. **Black out** makes it plain that there is no data there.
4. **Mirror one-sided sites to the other side** copies a site measured on one side only to the same site on the other side, for example left calf to right calf, so the body looks even. Mirrored sites have hollow markers and are labelled *mirrored* on the body and in the figure. They never count towards mean skin temperature. Only use mirroring where it is reasonable to assume left and right are alike, and say so in your methods.

## Procedure 4: Calculate mean skin temperature

1. Under **Mean skin temperature**, choose a formula.
2. Check that each site in the formula has a region assigned. They are filled in automatically from the standard sites, and you can change any of them.
3. Read the value in the top-right corner of the body view. It is shown only when every site in the formula has a value, so it never quietly averages fewer sites than the formula needs.

| Formula | Weights |
|---|---|
| ISO 9886, 8-site [1, 3] | forehead 0.07, right scapula 0.175, left upper chest 0.175, right upper arm 0.07, left lower arm 0.07, left hand 0.05, right anterior thigh 0.19, left calf 0.20 |
| ISO 9886, 4-site [1, 3] | neck 0.28, right scapula 0.28, left hand 0.16, right shin 0.28 |
| Ramanathan 4-site [2] | chest 0.3, upper arm 0.3, thigh 0.2, leg 0.2 |

The formulas give different answers on the same data, so report the one you used [3].

## Procedure 5: Export a figure

1. Under **Figure**, add a title. Choose **Front and back** and **Label sites with their values**.
2. Scrub to the time point you want. The figure shows that moment, and the time, file name and mean skin temperature go in the caption.
3. Click **Download PNG** (3× resolution) or **Download SVG** (Arial text, editable in Illustrator, Inkscape or PowerPoint).
4. Each site is labelled once, on whichever view shows it best. A note at the bottom records the fill mode, spread limit, mirroring and body model.

![Exported figure: front and back views, black-out beyond 20 cm, mirrored sites marked with hollow circles, labels and colour bar](docs/figure.jpg)

## Data file format

```
Time (min),Forehead,Scapula R,Chest L,Upper arm R,Forearm L,Hand L,Thigh R,Calf L
0.0,34.63,34.03,34.21,33.57,33.38,32.40,33.18,32.66
0.5,34.62,34.05,34.18,33.66,33.44,32.47,33.17,32.53
```

- Use a decimal point or a decimal comma. Blank, `NA` and `-` cells are treated as missing, and a missing value drops out of the map rather than counting as zero.
- Sides are read from `L`, `R`, `left`, `right`, `Lt` and `Rt` anywhere in the header.
- `examples/heat-trial.csv` is a simulated 65-minute heat trial (10 min rest, 40 min walking, 15 min recovery) in this format.

## Troubleshooting

| Problem | Fix |
|---|---|
| A column isn't matched | Its name has no recognisable site. Select a region and choose the column by hand |
| `Chest (L)` didn't match my right-chest site | Sides must agree. Add the left site, or rename the column |
| The mean skin temperature says "Needs every site" | One or more formula sites has no value at this time point. Check the assignments under **Mean skin temperature** |
| Nothing was mirrored | Every measured site already has its pair, or sits on the midline |
| The example won't load | The page is opened as a file. Use the GitHub Pages link, or run `npx serve .` |

## Method notes

- **Bodies.** The male and female bodies are MakeHuman's default young-adult figures, built from its base mesh and macro targets. These were released as CC0 (public domain) in 2020 [4, 5]. Preset sites are placed from MakeHuman's own joint positions, so a site lands in the same anatomical spot on both bodies. Both bodies share one mesh, so your regions carry over exactly when you switch.
- **Distances follow the skin.** Region size, spread limits and the smooth fill use distances measured along the skin surface, using Dijkstra's shortest paths over the mesh [6], not straight lines. Without that, colour would jump from the inner arm to the torso, or from one thigh to the other.
- **Smooth fill.** Inverse-distance weighting (power 2) on those skin distances [7]. It is exact at each site, and a site with no value at a given moment drops out. It is a visual interpolation, not a thermal model, and the figure says so.
- **Colour.** The default map is a smooth blue-to-red diverging scale [8].
- **Mirroring.** MakeHuman's mesh is symmetric, so each point has an exact left/right partner. Mirrored values are copies for display only.
- **Validation.** Run `npm test`. The tests cover file parsing (delimiters, decimal commas, BOM, clock times, midnight rollover, real `.xlsx` files), name matching, and that both bodies are single closed surfaces with every site on them. They also check that left sites mirror onto right sites within 3 cm, that skin distance is longer than straight-line distance across gaps, both fills with missing values, the spread limit, the formula weights against a hand calculation, and the figure labels.

## References

1. ISO 9886:2004. *Ergonomics — Evaluation of thermal strain by physiological measurements*. International Organization for Standardization, Geneva.
2. Ramanathan NL (1964). A new weighting system for mean surface temperature of the human body. *J Appl Physiol* 19:531–533. doi:10.1152/jappl.1964.19.3.531
3. Martinez-Tellez B, Sanchez-Delgado G, Acosta FM, Alcantara JMA, Boon MR, Rensen PCN, Ruiz JR (2017). Differences between the most used equations in BAT-human studies to estimate parameters of skin temperature in young lean men. *Sci Rep* 7. doi:10.1038/s41598-017-10444-5
4. Bastioni M, Re S, Misra S (2008). Ideas and methods for modeling 3D human figures: the principal algorithms used by MakeHuman and their implementation in a new approach to parametric modeling. *Proceedings of COMPUTE '08*, ACM. doi:10.1145/1341771.1341782
5. MakeHuman Community. MakeHuman licence (assets CC0 since September 2020). github.com/makehumancommunity/makehuman/blob/master/LICENSE.md
6. Dijkstra EW (1959). A note on two problems in connexion with graphs. *Numer Math* 1:269–271. doi:10.1007/BF01386390
7. Shepard D (1968). A two-dimensional interpolation function for irregularly-spaced data. *Proceedings of the 1968 23rd ACM National Conference*, 517–524. doi:10.1145/800186.810616
8. Moreland K (2009). Diverging color maps for scientific visualization. In *Advances in Visual Computing (ISVC 2009)*, LNCS 5876:92–103. doi:10.1007/978-3-642-10520-3_9

## For developers

The page uses JavaScript modules, so serve the folder:

```
npx serve .
npm test
```

To rebuild the bodies from MakeHuman's source:

```
git clone --depth 1 --filter=blob:none --sparse https://github.com/makehumancommunity/makehuman mh
git -C mh sparse-checkout set --no-cone /makehuman/data/3dobjs/ /makehuman/data/targets/macrodetails/
pip install numpy trimesh rtree
python tools/make_bodies.py mh/makehuman/data
```

```
src/app.js            interface, regions, data mapping, playback, export
src/viewer.js         three.js viewport, picking, markers, still renders
src/figure.js         SVG figure builder
src/bodies.js         MakeHuman male and female meshes, mirror map and site positions (generated)
src/core/             data, xlsx, surface, mirror, colour, mst, body (no DOM, tested in Node)
tools/make_bodies.py  builds src/bodies.js from MakeHuman
vendor/three/         three.js r170 (MIT)
```

## Disclaimer

SkinMap is for research and teaching. It is not a medical device: do not use it for diagnosis, for clinical decisions, or to judge heat safety during work or exercise. Colour between sites is interpolated, and mirrored sites are copies, so neither is a measurement. Only the sites themselves are measured. The bodies are generic MakeHuman figures and will not match a particular person's anatomy. The example trial is simulated data. Check mean skin temperature against your own calculation before you publish. Provided as is, with no warranty (see the MIT licence). SkinMap is not affiliated with or endorsed by ISO or the MakeHuman project.

## Also by me

[GelFig](https://github.com/tbyte1133/gelfig): gel image to a sized, quantified, labelled figure. [MethodFig](https://github.com/tbyte1133/methodfig): methods text to an editable step-by-step schematic.

MIT licence. Body meshes from MakeHuman (CC0). three.js is MIT licensed (see `vendor/three/LICENSE`).
