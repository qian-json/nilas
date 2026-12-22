# Nilas

## What

Nilas estimates how thick the ice on a lake is today from the daily weather since the season began, and draws the ice as a 3D block cut open. It runs in your browser with no account or server.

## How it works

1. **Lookup.** You search for a lake or tap it on the map. Nilas gets the lake outline from OpenStreetMap and sorts it by area: pond, small lake or large lake.
2. **Weather.** Nilas downloads daily air temperature, snowfall and snow depth from Open-Meteo, from 1 September (1 March in the south) to 7 days ahead.
3. **Freeze-up.** Nilas sums the degrees below 0 °C, minus those above. The lake freezes over at 6 °C·days for a pond, 30 for a small lake and 80 for a large lake (middle settings).
4. **Growth.** Nilas grows the ice by Stefan's law: thickness grows with the square root of the summed cold. 1 cm of snow insulates like 5 to 12 cm of ice.
5. **White ice and melt.** When snow pushes the ice below the water line, water floods the snow. Nilas freezes the slush into white ice. On warm days Nilas melts the snow, then the ice.
6. **Band.** Nilas runs steps 3 to 5 three times, with low, middle and high settings.

## Answers

Nilas answers from today's low estimate:

- No ice in any run: "Nilas estimates that this lake has no ice today."
- Under 4 inches (10 cm), or no weather for today: "Do not walk on this ice."
- 4 inches (10 cm) or more: "Drill a hole and measure the ice before you walk on it."

4 inches is the Minnesota DNR minimum for one person on new, clear ice, and Nilas uses it everywhere. For white ice, the DNR doubles it to 8 inches (20 cm). Nilas never says that ice will hold you.

## Accuracy

ACCURACY-PLACEHOLDER: measured accuracy goes here.

The backtest holds 187 freeze-up dates and 1,308 ice thicknesses measured on 31 lakes from 2014 to 2026.

## Limits

- The weather comes from one grid cell 9 to 25 km wide. Nilas cannot see springs, currents, cracks or ridges, where the ice can be thinner.
- Area stands in for depth. A small, deep lake can freeze later than Nilas estimates.
- Early ice is thinner toward the middle of a lake (Minnesota DNR).
- The days after today come from a forecast that can change.

## Data and licenses

- Lake outlines, place names and the map are © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the [ODbL](https://opendatacommons.org/licenses/odbl/). Nilas reads them through [Nominatim](https://nominatim.org/), [Photon](https://photon.komoot.io/) by Komoot and the [Overpass API](https://overpass-api.de/).
- Nilas uses [weather data by Open-Meteo.com](https://open-meteo.com/), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- The 4-inch and 8-inch figures come from the [Minnesota DNR](https://dnr.state.mn.us/safety/ice/thickness.html).

## Run

```sh
npm install
npm run dev     # http://localhost:5260
npm test
npm run build
```

## License

Nilas uses the MIT License. The full text is in [the license file](LICENSE).

## The name

Nilas is the sea-ice term for a thin, elastic crust of ice up to 10 cm (4 inches) thick.
