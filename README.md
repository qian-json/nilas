# Nilas

Nilas estimates the ice thickness on a lake from the daily weather since the lake froze over. Nilas does not measure the ice. The ice on your lake can be thinner than any number Nilas shows, so drill a hole and measure the ice before you walk on it.

## What Nilas does

1. You search for a lake by name, use your location, or tap a lake on the map.
2. Nilas looks up the outline of the lake on OpenStreetMap.
3. Nilas downloads the daily air temperature, snowfall and snow depth at the lake from Open-Meteo, from 1 September (1 March in the southern hemisphere) to 7 days past today.
4. Nilas estimates the date range in which the lake froze over.
5. Nilas grows the ice one day at a time from that date. It runs three sets of model settings side by side and shows a low, a middle and a high estimate.
6. Nilas draws a cross-section of the ice. You can move a slider to see the estimate for any day from freeze-up to the end of the forecast.

## The three answers

Nilas picks its answer from the low end of today's estimate. It gives one of these three answers:

- **Open water.** Nilas estimates that the lake has no ice today.
- **Under 4 inches.** The low end of the estimate is under 4 inches (10 cm). Minnesota DNR: stay off ice thinner than 4 inches. Nilas tells you not to walk on the ice.
- **Possibly 4 inches or more.** The low end of the estimate reaches 4 inches (10 cm). Nilas tells you to drill a hole and measure the ice before you walk on it. The Minnesota DNR gives 4 inches as the minimum for one person on new, clear ice, and 8 inches (20 cm) for white ice.

Nilas does not tell you that ice is safe to walk on. The Minnesota DNR, the Wisconsin DNR and the Lifesaving Society all say that no thickness of ice comes with a guarantee.

## What Nilas cannot see

Nilas uses the weather at one grid point near the middle of the lake. It cannot see springs, inlets, outlets, currents, pressure ridges or cracks, and the ice near any of them can be thinner. Early-season ice grows out from the shore, and the Minnesota DNR warns that it is thinner toward the middle of the lake. The estimate for future days comes from a weather forecast, and the forecast can change.

## Run it

```sh
npm install
npm run dev     # http://localhost:5260
npm test
npm run build
```

## Data

- Lake outlines and place search: OpenStreetMap contributors, through Nominatim, Photon and Overpass.
- Weather: Open-Meteo historical archive and forecast APIs.
- Thickness guidance: Minnesota DNR, "General ice thickness guidelines" (dnr.state.mn.us/safety/ice/thickness.html).

## The name

Nilas is the sea-ice term for a thin, elastic crust of ice up to 10 cm (4 inches) thick.

## License

MIT
