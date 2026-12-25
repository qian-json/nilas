## Yellowknife on the water-temperature freeze-up model (accuracy 23ff416, trial merge)

This section repeats the Yellowknife diagnosis on a trial merge of the accuracy branch at 23ff416 (freeze-up from a slab water model) into the live-check branch at dc084a8, src/core hash 5a80023edc46, on the same saved weather (0 network requests). The merge is not committed: one existing test of the answer review (the Kyyvesi reading of 9 Dec 2023, reason new-ice) fails on that combination, and no commit may leave a test failing. Everything above this section is on the committed model, src/core hash 2c47b59cd737.

### Cause

- Measuring day. The city's "as of" date is 1 to 15 days after the tests. Of the 7 lakes below the low edge on 7 Dec, 6 are inside the band on every day they were measured: Back Bay (Great Slave Lake), Fault Lake, Frame Lake, Long Lake, Niven Lake and Rat Lake. On the days measured, 1 scored row of 14 is below the low edge.
- Snow is not the cause. Open-Meteo's snow depth is within 2 cm of the ECCC station's on every day measured, and the station's snowfall and snow depth move the low edge by at most 3.7 cm; with them, 1 scored row would be below the low edge: Jackfish Lake on 6 Dec 2026 (low edge 15.4 cm, measured 15.2 cm).
- Freeze-up date. The association found 1 to 5.5 inches of ice within 30 m of the shore on 7 and 8 Nov at 10 lakes of 11, and none at Yellowknife Bay (Great Slave Lake), while Nilas's middle track froze the small lakes on 7 Nov 2026 to 13 Nov 2026. Freezing earlier, with the shallow depth of the size class, the depth of the early run, for all three runs, so each run freezes up as early as the water model allows, raises the low edge on 13 scored rows and lowers it on 1 scored row, and gives 1 scored row below the low edge: Jackfish Lake on 6 Dec 2026 (low edge 17.4 cm, measured 15.2 cm).
- What is left: Jackfish Lake on 6 Dec 2026, 3.1 cm below the low edge (15.2 cm measured, low edge 18.3 cm). The association wrote "Poor white ice" beside the site, and its 6 Dec email to Cabin Radio said the thickness there varied between the spots measured. With station snow the low edge is 15.4 cm (still 0.2 cm below); with the earlier freeze-up it is 17.4 cm (still 2.2 cm below). The step of the reading is 1.27 cm.
- Open water: on 8 Nov 2026 the first table writes open water beside the 34 Morrison Dr. (Back Bay) site of Back Bay (Great Slave Lake), and Nilas's high estimate showed 8.8 cm of ice (miss, dangerous: 1 estimate shows ice on an open lake). The same table gives 1 in at 0 m and 3 in at 0 m at the shore there.
- Open water: on 7 Nov 2026 the first table writes open water beside the Grace Lake (203 Grace Lake blvd) site of Grace Lake, and Nilas's high estimate showed 6.8 cm of ice (miss, dangerous: 1 estimate shows ice on an open lake). The same table gives 1.5 in at 0 m at the shore there.
- Open water: on 8 Nov 2026 the first table writes open water beside the Grace Lake (Off 180 Kam Lake Rd.) site of Grace Lake, and Nilas's high estimate showed 7.1 cm of ice (miss, dangerous: 1 estimate shows ice on an open lake). The same table gives 2.5 in at 0 m at the shore there.
- Open water: on 8 Nov 2026 the first table writes open water beside the Kam Lake (off of Curry Drive) site of Kam Lake, and Nilas's high estimate showed 6.5 cm of ice (miss, dangerous: 1 estimate shows ice on an open lake). The same table gives 3 in at 7.5 m and 5 in at 30 m at the shore there.
- Open water: on 8 Nov 2026 the first table writes open water beside 2 sites of Long Lake, and Nilas's high estimate showed 10.9 cm of ice (miss, dangerous: 2 estimates show ice on an open lake). The same table gives 4 in at 0 m and 5 in at 0 m at the shore there.
- Open water: on 8 Nov 2026 the first table writes open water beside 4 sites of Yellowknife Bay (Great Slave Lake), and Nilas's high estimate showed 7.9 cm of ice (miss, dangerous: 1 estimate shows ice on an open lake). The same table gives 0 in at 0 m, 0 in at 0 m, 0 in at 0 m and 0 in at 0 m at the shore there.
- The lake behind Kasteel Drive (the city's "Lagoon (Kasteel Drive)") is left out, because neither the city nor the association names the water body.

### Measuring day and rescored result

Rescored, each lake on the day the association measured it. Sites under 100 m from shore are listed and not scored (the association itself reports six inches "either in the middle or at distances over 100 metres from shore"); the result they would get is given anyway.

| Lake | Day measured | Sites (association's table) | Measured | Nilas that day | Result |
|---|---|---|---|---|---|
| Back Bay (Great Slave Lake) | 29 Nov 2026 | 34 Morrison Dr. (Back Bay): 7 in at 150 m; Wardair Dock (Back Bay): 7 in at 180 m | 17.8 cm | 0 to 26.6 cm (middle 17.8 cm) | hit |
| Fault Lake | 29 Nov 2026 | Fault Lake: 6 in at middle | 15.2 cm | 11 to 26 cm (middle 19.8 cm) | hit |
| Frame Lake | 29 Nov 2026 | Frame Lake (by Cityhall): 7 in at 250 m; Frame Lake (by Co-op): 6.5 in at 200 m | 17.2 cm | 7.7 to 27.1 cm (middle 17.7 cm) | hit |
| Grace Lake | 29 Nov 2026 | Grace Lake (Off 180 Kam Lake Rd.): 7 in at 250 m; Grace Lake (209 Grace Lake blvd): 7 in at middle | 17.8 cm | 0 to 26.5 cm (middle 18.5 cm) | hit |
| Grace Lake | 6 Dec 2026 | Grace Lake (Off 180 Kam Lake Rd.): 10.5 in at 400 m; Grace Lake (209 Grace Lake blvd): 10.5 in at middle | 26.7 cm | 14.3 to 34 cm (middle 24.2 cm) | hit |
| Jackfish Lake | 29 Nov 2026 | Stock Lake (Jackfish) bottom of sliding hill: 5 in at 30 m | 12.7 cm | 7.9 to 28.4 cm (middle 18.4 cm) | listed, not scored; would be hit |
| Jackfish Lake | 6 Dec 2026 | Stock Lake (Jackfish) bottom of sliding hill: 6 in at 150 m | 15.2 cm | 18.3 to 35.7 cm (middle 24 cm) | miss, dangerous: 3.1 cm below the low edge |
| Kam Lake | 29 Nov 2026 | Kam Lake (by City Garage): 5.5 in at 100 m; Kam Lake (off of Curry Drive): 8 in at 300 m | 17.2 cm | 0 to 26.1 cm (middle 18.3 cm) | hit |
| Kam Lake | 6 Dec 2026 | Kam Lake (by City Garage): 7.5 in at 300 m | 19.1 cm | 14.2 to 33.5 cm (middle 23.9 cm) | hit |
| Long Lake | 29 Nov 2026 | Long Lake (Float Plane Launch): 7.5 in at 210 m; Long Lake (Boat Launch): 7 in at 270 m | 18.4 cm | 7.9 to 29 cm (middle 19.8 cm) | hit |
| Niven Lake | 22 Nov 2026 | Niven Lake: 6 in at middle | 15.2 cm | 0 to 18.9 cm (middle 11.2 cm) | hit |
| Range Lake | 29 Nov 2026 | Range Lake (behind Shell): 8 in at 250 m; Range Lake (by Parker Field): 6.5 in at middle | 18.4 cm | 0 to 26.7 cm (middle 18.7 cm) | hit |
| Rat Lake | 22 Nov 2026 | Rat Lake: 6 in at middle | 15.2 cm | 0 to 18 cm (middle 12.6 cm) | hit |
| Yellowknife Bay (Great Slave Lake) | 22 Nov 2026 | Dettah Ice Road (School Draw): 6 in at 400 m | 15.2 cm | 0 to 18.3 cm (middle 13.7 cm) | hit |
| Yellowknife Bay (Great Slave Lake) | 29 Nov 2026 | Yellowknife Bay (Boat Launch): 8 in at 210 m; Yellowknife Bay (by Air Tindi): 8.5 in at 180 m; Yellowknife Bay (Gov Dock): 8 in at middle | 20.7 cm | 0 to 27.1 cm (middle 21.6 cm) | hit |

On 7 Dec, 4 of 11 lakes were inside the band and 7 below the low edge. On the days measured, the 14 scored thickness rows from these lakes (the readings of the 6 Dec table, which Kam Lake and Yellowknife Bay split over two days each, plus the 29 Nov readings that the 6 Dec table replaced) give 13 inside the band, 1 below the low edge and 0 above the high edge. Below the low edge: Jackfish Lake on 6 Dec 2026, 15.2 cm measured against a low edge of 18.3 cm.


The tables give thickness to half an inch (1.27 cm). On 7 Dec, Fault Lake and Rat Lake were below the low edge by less than that step (6 in, 15.2 cm, against 15.3 cm and 15.3 cm); they were counted as misses then, and the step does not change any count here.

### Open water on the first test day

The first table (sent out 9 Nov 2026) writes "open water" beside sites on 5 lakes. Each is scored as an open lake on that day.

| Lake | Day | Nilas that day | Result |
|---|---|---|---|
| Back Bay (Great Slave Lake) | 8 Nov 2026 | 0 to 8.8 cm (middle 0 cm) | miss, dangerous: 1 estimate shows ice on an open lake |
| Grace Lake | 7 Nov 2026 | 0 to 6.8 cm (middle 0 cm) | miss, dangerous: 1 estimate shows ice on an open lake |
| Grace Lake | 8 Nov 2026 | 0 to 7.1 cm (middle 0 cm) | miss, dangerous: 1 estimate shows ice on an open lake |
| Kam Lake | 8 Nov 2026 | 0 to 6.5 cm (middle 0 cm) | miss, dangerous: 1 estimate shows ice on an open lake |
| Long Lake | 8 Nov 2026 | 0 to 10.9 cm (middle 5.3 cm) | miss, dangerous: 2 estimates show ice on an open lake |
| Yellowknife Bay (Great Slave Lake) | 8 Nov 2026 | 0 to 7.9 cm (middle 0 cm) | miss, dangerous: 1 estimate shows ice on an open lake |

### Snow and freeze-up

Snow on the ground at the ECCC station [YELLOWKNIFE, climate ID 2204101](https://climate.weather.gc.ca/climate_data/daily_data_e.html?StationID=51058) is set beside the Open-Meteo snow depth Nilas read for the lake, and the snow Nilas had on the ice (middle run). Neither the city page nor ECCC gives a freeze-up date for these lakes; the association's first table (7 and 8 Nov) is the earliest dated report of ice on them.

| Lake | Day measured | Open-Meteo snow depth | ECCC snow on the ground | Nilas snow on the ice |
|---|---|---|---|---|
| Back Bay (Great Slave Lake) | 29 Nov 2026 | 8 cm | 8 cm | 2.4 cm |
| Fault Lake | 29 Nov 2026 | 8 cm | 8 cm | 2.1 cm |
| Frame Lake | 29 Nov 2026 | 8 cm | 8 cm | 2.6 cm |
| Grace Lake | 29 Nov 2026 | 6 cm | 8 cm | 2.2 cm |
| Grace Lake | 6 Dec 2026 | 8 cm | 9 cm | 3.2 cm |
| Jackfish Lake | 29 Nov 2026 | 8 cm | 8 cm | 2.5 cm |
| Jackfish Lake | 6 Dec 2026 | 10 cm | 9 cm | 3.7 cm |
| Kam Lake | 29 Nov 2026 | 6 cm | 8 cm | 2.2 cm |
| Kam Lake | 6 Dec 2026 | 8 cm | 9 cm | 3.2 cm |
| Long Lake | 29 Nov 2026 | 8 cm | 8 cm | 2.5 cm |
| Niven Lake | 22 Nov 2026 | 5 cm | 5 cm | 1.3 cm |
| Range Lake | 29 Nov 2026 | 6 cm | 8 cm | 2.2 cm |
| Rat Lake | 22 Nov 2026 | 5 cm | 5 cm | 0.6 cm |
| Yellowknife Bay (Great Slave Lake) | 22 Nov 2026 | 5 cm | 5 cm | 0.3 cm |
| Yellowknife Bay (Great Slave Lake) | 29 Nov 2026 | 8 cm | 8 cm | 1.3 cm |

On the 15 rows with both values, Open-Meteo's snow depth differs from the station's by at most 2 cm. Nilas had at most 3.7 cm of snow on the ice on these days, because the model only gathers snow that falls after its own freeze-up date and settles it to half its depth.

| Lake | Size class (area) | Nilas freeze-up: early, middle, late | First table, 7 and 8 Nov | Nilas on 8 Nov |
|---|---|---|---|---|
| Back Bay (Great Slave Lake) | small (1.468 km²) | 28 Oct 2026, 10 Nov 2026, 30 Nov 2026 | 34 Morrison Dr. (Back Bay): 1 in at 0 m, open water; Wardair Dock (Back Bay): 3 in at 0 m, overflow | 0 to 8.8 cm (middle 0 cm) |
| Fault Lake | pond (0.066 km²) | 29 Oct 2026, 16 Nov 2026, 28 Nov 2026 | Fault Lake: 5 in at 10 m | 0 to 8.4 cm (middle 0 cm) |
| Frame Lake | small (0.879 km²) | 28 Oct 2026, 8 Nov 2026, 29 Nov 2026 | Frame Lake (by Cityhall): 5.5 in at 30 m, distance written as 30 over a struck-out 100; Frame Lake (by Co-op): 4.5 in at 15 m | 0 to 9.6 cm (middle 1.9 cm) |
| Grace Lake | small (0.613 km²) | 29 Oct 2026, 10 Nov 2026, 1 Dec 2026 | Grace Lake (Off 180 Kam Lake Rd.): 2.5 in at 0 m, open water visible at a distance from shore; Grace Lake (203 Grace Lake blvd): 1.5 in at 0 m (7 Nov 2026), open water visible at a distance from shore | 0 to 7.1 cm (middle 0 cm) |
| Jackfish Lake | small (0.51 km²) | 28 Oct 2026, 8 Nov 2026, 29 Nov 2026 | Stock Lake (Jackfish) bottom of sliding hill: 3 in at 5 m | 0 to 10.3 cm (middle 2.1 cm) |
| Kam Lake | small (2.161 km²) | 29 Oct 2026, 13 Nov 2026, 1 Dec 2026 | Kam Lake (by City Garage): 3 in at 7.5 m; Kam Lake (off of Curry Drive): 5 in at 30 m, open water visible at a distance from shore | 0 to 6.5 cm (middle 0 cm) |
| Long Lake | small (1.118 km²) | 28 Oct 2026, 7 Nov 2026, 29 Nov 2026 | Long Lake (Float Plane Launch): 4 in at 0 m, open water; Long Lake (Boat Launch): 5 in at 0 m, open water | 0 to 10.9 cm (middle 5.3 cm) |
| Niven Lake | small (0.103 km²) | 28 Oct 2026, 8 Nov 2026, 29 Nov 2026 | Niven Lake: 5 in at 5 m | 0 to 9.6 cm (middle 1.9 cm) |
| Range Lake | small (0.213 km²) | 29 Oct 2026, 10 Nov 2026, 1 Dec 2026 | Range Lake (behind Shell): 4.5 in at 15 m; Range Lake (by Parker Field): 5 in at 30 m | 0 to 7.1 cm (middle 0 cm) |
| Rat Lake | pond (0.037 km²) | 29 Oct 2026, 16 Nov 2026, 28 Nov 2026 | Rat Lake: 5 in at 30 m | 0 to 8.4 cm (middle 0 cm) |
| Yellowknife Bay (Great Slave Lake) | large (103.291 km²) | 29 Oct 2026, 17 Nov 2026, 11 Dec 2026 | Dettah Ice Road (School Draw): 0 in at 0 m, open water; Yellowknife Bay (Boat Launch): 0 in at 0 m, open water; Yellowknife Bay (by Air Tindi): 0 in at 0 m, open water; Yellowknife Bay (Gov Dock): 0 in at 0 m, open water | 0 to 7.9 cm (middle 0 cm) |

### Diagnostic runs (not the app)

Two changes to the inputs, each run on the same saved weather, to see which one moves the low edge: (1) the ECCC station's snowfall and snow on the ground in place of Open-Meteo's; (2) the shallow depth of the size class, the depth of the early run, for all three runs, so each run freezes up as early as the water model allows, which brings the freeze-up closer to the ice the association found on 7 and 8 Nov.

| Lake | Day measured | Measured | Low edge (app) | Low edge with station snow | Low edge with earlier freeze-up |
|---|---|---|---|---|---|
| Back Bay (Great Slave Lake) | 29 Nov 2026 | 17.8 cm | 0 cm | 0 cm | 11.9 cm |
| Fault Lake | 29 Nov 2026 | 15.2 cm | 11 cm | 7.3 cm | 11.7 cm |
| Frame Lake | 29 Nov 2026 | 17.2 cm | 7.7 cm | 5.3 cm | 12.6 cm |
| Grace Lake | 29 Nov 2026 | 17.8 cm | 0 cm | 0 cm | 12.6 cm |
| Grace Lake | 6 Dec 2026 | 26.7 cm | 14.3 cm | 13.6 cm | 16.2 cm |
| Jackfish Lake | 29 Nov 2026 | 12.7 cm | 7.9 cm | 5.5 cm | 14 cm |
| Jackfish Lake | 6 Dec 2026 | 15.2 cm | 18.3 cm | 15.4 cm | 17.4 cm |
| Kam Lake | 29 Nov 2026 | 17.2 cm | 0 cm | 0 cm | 13.1 cm |
| Kam Lake | 6 Dec 2026 | 19.1 cm | 14.2 cm | 13.5 cm | 16.8 cm |
| Long Lake | 29 Nov 2026 | 18.4 cm | 7.9 cm | 5.5 cm | 14.6 cm |
| Niven Lake | 22 Nov 2026 | 15.2 cm | 0 cm | 0 cm | 8.8 cm |
| Range Lake | 29 Nov 2026 | 18.4 cm | 0 cm | 0 cm | 12.7 cm |
| Rat Lake | 22 Nov 2026 | 15.2 cm | 0 cm | 0 cm | 8.1 cm |
| Yellowknife Bay (Great Slave Lake) | 22 Nov 2026 | 15.2 cm | 0 cm | 0 cm | 8.3 cm |
| Yellowknife Bay (Great Slave Lake) | 29 Nov 2026 | 20.7 cm | 0 cm | 0 cm | 12.8 cm |

Station snow moves the low edge by at most 3.7 cm on these rows.
Jackfish Lake on 6 Dec 2026: measured 15.2 cm; low edge 18.3 cm in the app, 15.4 cm with station snow, 17.4 cm with the earlier freeze-up (still 2.2 cm below).
