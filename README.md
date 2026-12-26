# Nilas

## What

Nilas estimates today's ice thickness on a lake from the daily weather and draws the ice cut open. It runs in your browser with no account. The published page counts its visits in a small database (`supabase/`) and stores nothing about a person.

## How it works

1. Nilas finds the lake on OpenStreetMap and sorts it by area: pond, small or large lake.
2. Nilas downloads daily temperature, snowfall and snow depth from Open-Meteo since 1 September (1 March in the south), and a forecast, which can change, for 7 days ahead.
3. Nilas adds up the degrees below 0 °C each day and takes off the degrees above it. The lake freezes over at 6 °C·days for a pond, 30 for a small lake and 80 for a large lake (middle settings).
4. Ice grows with the square root of the summed cold (Stefan's law). 1 cm of snow insulates like 5 to 12 cm of ice.
5. Snow that pushes the ice under water freezes into white ice. Warm days melt snow, then ice.
6. Steps 3 to 5 run with low, middle and high settings.

## Answers

- No ice in any run: "Nilas estimates that this lake has no ice today."
- Low estimate under the [Minnesota DNR](https://www.dnr.state.mn.us/safety/ice/thickness.html) minimum of 4 inches (10 cm) at the start or end of today, with white ice counted at half its thickness, as the DNR advises: "Do not walk on this ice." Nilas also says this for ice 7 days old or less, after a thaw, rain, slush or heavy snow, and with no weather for today.
- Otherwise: "This ice is likely thick enough", with "Drill a hole and measure the ice first" right under it.

Nilas never says that ice will hold you.

## Accuracy

Held-out test 2 (22 Dec 2026, commit 8a05d89) compares Nilas with measured ice on 57 lakes. No number in the model was fitted to these readings.

| Held-out lakes | Result |
| --- | --- |
| Low estimate at or below the measured ice (1,681 readings) | 97.4% |
| Middle estimate, mean miss | 12.3 cm |
| Freeze-up date, mean miss (184 dates) | 11.8 days |
| Winters with no freeze-up while the lake froze | 3 |
| "Drill a hole" days over less than 10 cm of ice, by the low estimate alone | 4 |

1,434 readings come from 14 lakes in Finland and 247 from 21 lakes in North America, 178 of those from 4 lakes in Canada in 10 winters between 1979-80 and 2015-16. So these numbers say little about North America today.

## Limits

- Nilas reads the weather for a grid cell 9 to 28 km wide. It cannot see springs, currents, cracks or ridges.
- Area stands in for depth, so a small, deep lake can freeze later than estimated.

## Data and licenses

- Lake outlines, place names and the map are © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under the [ODbL](https://opendatacommons.org/licenses/odbl/). Nilas reads them through [Nominatim](https://nominatim.org/), [Photon](https://photon.komoot.io/) and the [Overpass API](https://overpass-api.de/).
- Nilas uses [weather data by Open-Meteo.com](https://open-meteo.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Run

```sh
npm install
npm run dev     # http://localhost:5260
npm test
npm run build
npx vite-node scripts/backtest/baseline.ts   # backtest against measured ice (downloads public data)
```

## License

Nilas uses the MIT License. The full text is in [the license file](LICENSE).

## The name

Nilas is the sea-ice term for a thin, elastic crust of ice up to 10 cm (4 inches) thick.
