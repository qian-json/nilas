// The sweep's water bodies: one point each, with the answer Nilas should give.
//
// kind 'lake': the point is on open water of a lake, reservoir, pond or a
//   bay of a lake; `name` must match the found lake's name (OpenStreetMap
//   names are often in the local language, so the patterns allow both).
// kind 'river': the point is on flowing water. The right answer names it as
//   flowing water; returning a lake is wrong.
// kind 'sea': the point is on salt or brackish water (a sea, a tidal bay, a
//   fjord, a salt lake). The right answer is that Nilas does not estimate
//   sea ice; returning a lake is wrong.
// kind 'land': the point is on land (an island in a lake, a town). The right
//   answer is no lake.
//
// Coordinates were chosen by hand from published maps. On the first run on
// 22 December 2026, 10 hand-picked lake points fell outside the lake outline
// that a search by name opened; those were moved to the point farthest from
// shore inside that outline (athabasca, itasca, powderhorn, lake-george,
// tornetrask, mjosa, femunden, tekapo, te-anau, nahuel-huapi; prestvannet was
// moved the same way after its search text gained "Tromsø"). `query` is
// what a person would type to find the lake.
//
// River points: on 22 December 2026 four of the first six river points
// were on land (Nominatim's reverse lookup at zoom 18 named an apartment
// building in Krasnoyarsk, a car park in Budapest, Huntington Place in
// Detroit and the granite ball on the Strelka in St Petersburg). They were
// moved onto the river's own centre line, a vertex of the waterway line
// Nominatim returns for that river; the six rivers and the canal added
// that day were placed the same way. stlaw-quebec is left about 300 m off
// the centre line on purpose, as a tap that is not on the line.
import type { LatLon } from '../../src/core/types';

export type ExpectKind = 'lake' | 'river' | 'sea' | 'land';

export interface SweepPoint {
  /** Short id, used for fixture file names. */
  slug: string;
  label: string;
  region: string;
  at: LatLon;
  expect: ExpectKind;
  /** For kind 'lake': the found lake's name must match. */
  name?: RegExp;
  /** For kind 'lake': search text for the search-and-pick check. */
  query?: string;
  /** Why this point is in the sweep. */
  tags: string[];
}

const P = (
  slug: string,
  label: string,
  region: string,
  lat: number,
  lon: number,
  expect: ExpectKind,
  tags: string[],
  name?: RegExp,
  query?: string,
): SweepPoint => ({ slug, label, region, at: { lat, lon }, expect, tags, name, query });

export const POINTS: SweepPoint[] = [
  // ---------------------------------------------------------------- Canada
  P('gsl-ykbay', 'Great Slave Lake, Yellowknife Bay', 'Canada', 62.43, -114.33, 'lake', ['huge', 'bay'], /Great Slave|Yellowknife Bay/i, 'Great Slave Lake'),
  P('gsl-west', 'Great Slave Lake, west basin', 'Canada', 61.5, -114.5, 'lake', ['huge'], /Great Slave/i),
  P('great-bear', 'Great Bear Lake', 'Canada', 66.0, -121.0, 'lake', ['huge', 'arctic'], /Great Bear/i, 'Great Bear Lake'),
  P('athabasca', 'Lake Athabasca', 'Canada', 59.3551, -109.3747, 'lake', ['huge'], /Athabasca/i, 'Lake Athabasca'),
  P('winnipeg-n', 'Lake Winnipeg, north basin', 'Canada', 52.5, -97.8, 'lake', ['huge'], /Winnipeg/i, 'Lake Winnipeg'),
  P('simcoe', 'Lake Simcoe', 'Canada', 44.4, -79.35, 'lake', [], /Simcoe/i, 'Lake Simcoe'),
  P('nipissing', 'Lake Nipissing', 'Canada', 46.25, -79.8, 'lake', [], /Nipissing/i, 'Lake Nipissing'),
  P('st-jean', 'Lac Saint-Jean', 'Canada', 48.58, -72.05, 'lake', [], /Saint-Jean|St-Jean|Piekuakami/i, 'Lac Saint-Jean'),
  P('frame', 'Frame Lake, Yellowknife', 'Canada', 62.454, -114.39, 'lake', ['pond'], /Frame/i, 'Frame Lake Yellowknife'),
  P('louise', 'Lake Louise, Alberta', 'Canada', 51.4166, -116.225, 'lake', ['small', 'mountain'], /Louise/i, 'Lake Louise Alberta'),
  P('manic-island', 'Manicouagan Reservoir, island centre', 'Canada', 51.38, -68.7, 'land', ['island', 'reservoir']),
  P('stlaw-quebec', 'St. Lawrence River at Quebec City', 'Canada', 46.8, -71.2, 'river', ['river']),
  P('red-winnipeg', 'Red River at Winnipeg', 'Canada', 49.88964, -97.12578, 'river', ['river']),
  P('mackenzie', 'Mackenzie River at Fort Providence', 'Canada', 61.34165, -117.66581, 'river', ['river', 'arctic']),
  P('yukon-dawson', 'Yukon River at Dawson City', 'Canada', 64.07244, -139.43019, 'river', ['river', 'arctic']),
  P('rideau', 'Rideau Canal, Ottawa', 'Canada', 45.42277, -75.6897, 'river', ['river', 'canal']),
  P('hudson-bay', 'Hudson Bay', 'Canada', 58.5, -85.0, 'sea', ['salt']),
  P('james-bay', 'James Bay', 'Canada', 52.5, -80.0, 'sea', ['salt']),
  P('fundy', 'Bay of Fundy', 'Canada', 45.0, -65.5, 'sea', ['salt', 'tidal']),
  P('gulf-stlaw', 'Gulf of St. Lawrence', 'Canada', 48.0, -62.0, 'sea', ['salt']),

  // ------------------------------------------------- Great Lakes (US and Canada)
  P('superior', 'Lake Superior, open water', 'Great Lakes', 47.5, -87.5, 'lake', ['huge', 'border'], /Superior/i, 'Lake Superior'),
  P('superior-tbay', 'Lake Superior, Thunder Bay', 'Great Lakes', 48.4, -89.1, 'lake', ['huge', 'bay'], /Superior|Thunder Bay/i),
  P('superior-whitefish', 'Lake Superior, Whitefish Bay', 'Great Lakes', 46.65, -84.75, 'lake', ['huge', 'bay'], /Superior|Whitefish/i),
  P('chequamegon', 'Lake Superior, Chequamegon Bay', 'Great Lakes', 46.62, -90.85, 'lake', ['bay'], /Superior|Chequamegon/i),
  P('madeline-island', 'Madeline Island, Lake Superior', 'Great Lakes', 46.79, -90.68, 'land', ['island']),
  P('michigan', 'Lake Michigan', 'Great Lakes', 44.0, -87.0, 'lake', ['huge'], /Michigan/i, 'Lake Michigan'),
  P('green-bay', 'Lake Michigan, Green Bay', 'Great Lakes', 44.9, -87.75, 'lake', ['bay'], /Michigan|Green Bay/i, 'Green Bay'),
  P('huron', 'Lake Huron', 'Great Lakes', 44.5, -82.5, 'lake', ['huge', 'border'], /Huron/i, 'Lake Huron'),
  P('georgian', 'Lake Huron, Georgian Bay', 'Great Lakes', 45.3, -80.9, 'lake', ['bay'], /Huron|Georgian/i, 'Georgian Bay'),
  P('saginaw', 'Lake Huron, Saginaw Bay', 'Great Lakes', 43.85, -83.65, 'lake', ['bay'], /Huron|Saginaw/i),
  P('erie', 'Lake Erie', 'Great Lakes', 42.2, -81.2, 'lake', ['huge', 'border'], /Erie/i, 'Lake Erie'),
  P('ontario', 'Lake Ontario', 'Great Lakes', 43.6, -77.5, 'lake', ['huge', 'border'], /Ontario/i, 'Lake Ontario'),
  P('detroit-river', 'Detroit River at Detroit', 'Great Lakes', 42.31896, -83.06032, 'river', ['river', 'border']),

  // ---------------------------------------------------------- northern US
  P('mendota', 'Lake Mendota, Madison', 'US', 43.105, -89.42, 'lake', [], /Mendota/i, 'Lake Mendota'),
  P('monona', 'Lake Monona, Madison', 'US', 43.07, -89.36, 'lake', [], /Monona/i, 'Lake Monona'),
  P('wingra', 'Lake Wingra, Madison', 'US', 43.053, -89.418, 'lake', ['small'], /Wingra/i, 'Lake Wingra'),
  P('winnebago', 'Lake Winnebago, Wisconsin', 'US', 44.0, -88.42, 'lake', [], /Winnebago/i, 'Lake Winnebago'),
  P('mille-lacs', 'Mille Lacs Lake, Minnesota', 'US', 46.24, -93.65, 'lake', [], /Mille Lacs/i, 'Mille Lacs Lake'),
  P('bemidji', 'Lake Bemidji, Minnesota', 'US', 47.49, -94.865, 'lake', [], /Bemidji/i, 'Lake Bemidji'),
  P('itasca', 'Lake Itasca, Minnesota', 'US', 47.2189, -95.2076, 'lake', ['small'], /Itasca/i, 'Lake Itasca'),
  P('powderhorn', 'Powderhorn Lake, Minneapolis', 'US', 44.9421, -93.2565, 'lake', ['pond'], /Powderhorn/i, 'Powderhorn Lake Minneapolis'),
  P('harriet', 'Bde Unma (Lake Harriet), Minneapolis', 'US', 44.922, -93.3055, 'lake', ['small'], /Harriet|Unma/i, 'Lake Harriet'),
  P('lake-of-woods', 'Lake of the Woods', 'US', 49.2, -94.85, 'lake', ['border'], /Lake of the Woods|Lac des Bois/i, 'Lake of the Woods'),
  P('pepin', 'Lake Pepin (a lake in the Mississippi)', 'US', 44.5, -92.3, 'lake', ['river-lake'], /Pepin/i, 'Lake Pepin'),
  P('champlain', 'Lake Champlain', 'US', 44.53, -73.34, 'lake', ['border'], /Champlain/i, 'Lake Champlain'),
  P('memphremagog', 'Lake Memphremagog', 'US', 45.1, -72.27, 'lake', ['border'], /Memphr/i, 'Lake Memphremagog'),
  P('lake-george', 'Lake George, New York', 'US', 43.549, -73.6335, 'lake', [], /George/i, 'Lake George New York'),
  P('walden', 'Walden Pond, Massachusetts', 'US', 42.4392, -71.3433, 'lake', ['pond'], /Walden/i, 'Walden Pond'),
  P('quabbin', 'Quabbin Reservoir, Massachusetts', 'US', 42.4, -72.3, 'lake', ['reservoir'], /Quabbin/i, 'Quabbin Reservoir'),
  P('jko-reservoir', 'Central Park Reservoir, New York', 'US', 40.7853, -73.9628, 'lake', ['pond', 'reservoir'], /Onassis|Reservoir/i),
  P('flathead', 'Flathead Lake, Montana', 'US', 47.9, -114.1, 'lake', [], /Flathead/i, 'Flathead Lake'),
  P('yellowstone', 'Yellowstone Lake, Wyoming', 'US', 44.45, -110.35, 'lake', ['mountain'], /Yellowstone/i, 'Yellowstone Lake'),
  P('tahoe', 'Lake Tahoe', 'US', 39.1, -120.03, 'lake', ['border', 'mountain'], /Tahoe/i, 'Lake Tahoe'),
  P('great-salt', 'Great Salt Lake, Utah', 'US', 41.1, -112.5, 'sea', ['salt-lake']),
  P('okeechobee', 'Lake Okeechobee, Florida (warm control)', 'US', 26.95, -80.8, 'lake', ['warm'], /Okeechobee/i, 'Lake Okeechobee'),
  P('iliamna', 'Iliamna Lake, Alaska', 'US', 59.6, -155.0, 'lake', ['timezone'], /Iliamna/i, 'Iliamna Lake'),
  P('lake-hood', 'Lake Hood, Anchorage', 'US', 61.18, -149.97, 'lake', ['small', 'timezone'], /Hood|Spenard/i, 'Lake Hood Anchorage'),
  P('chesapeake', 'Chesapeake Bay', 'US', 39.0, -76.35, 'sea', ['salt', 'tidal']),
  P('cape-cod-bay', 'Cape Cod Bay', 'US', 41.85, -70.3, 'sea', ['salt']),
  P('puget', 'Puget Sound', 'US', 47.6, -122.45, 'sea', ['salt']),
  P('minneapolis', 'Downtown Minneapolis (land)', 'US', 44.977, -93.265, 'land', ['land']),

  // ------------------------------------------------------------- Finland
  P('oulujarvi', 'Oulujärvi', 'Finland', 64.3, 27.25, 'lake', [], /Oulujärvi|Oulu/i, 'Oulujärvi'),
  P('pielinen', 'Pielinen', 'Finland', 63.3, 29.6, 'lake', [], /Pielinen/i, 'Pielinen'),
  P('inari', 'Inarijärvi', 'Finland', 69.05, 27.95, 'lake', ['arctic', 'polar-night'], /Inari|Aanaar|Anár/i, 'Inarijärvi'),
  P('nasijarvi', 'Näsijärvi, Tampere', 'Finland', 61.6, 23.72, 'lake', [], /Näsijärvi/i, 'Näsijärvi'),
  P('gulf-finland', 'Gulf of Finland off Helsinki', 'Finland', 60.12, 24.95, 'sea', ['salt']),
  P('kemijoki', 'Kemijoki at Rovaniemi', 'Finland', 66.49657, 25.73776, 'river', ['river', 'arctic']),

  // -------------------------------------------------------------- Sweden
  P('vanern', 'Vänern', 'Sweden', 58.9, 13.3, 'lake', ['huge'], /Vänern/i, 'Vänern'),
  P('vattern', 'Vättern', 'Sweden', 58.3, 14.55, 'lake', [], /Vättern/i, 'Vättern'),
  P('siljan', 'Siljan', 'Sweden', 60.88, 14.8, 'lake', [], /Siljan/i, 'Siljan'),
  P('tornetrask', 'Torneträsk', 'Sweden', 68.4019, 18.8485, 'lake', ['arctic', 'polar-night'], /Torneträsk|Duortnosjávri/i, 'Torneträsk'),
  P('bothnia', 'Gulf of Bothnia', 'Sweden', 62.5, 19.5, 'sea', ['salt']),

  // -------------------------------------------------------------- Norway
  P('mjosa', 'Mjøsa', 'Norway', 60.7285, 11.0004, 'lake', [], /Mjøsa/i, 'Mjøsa'),
  P('femunden', 'Femunden', 'Norway', 62.1054, 11.8137, 'lake', [], /Femund/i, 'Femunden'),
  P('prestvannet', 'Prestvannet, Tromsø', 'Norway', 69.6598, 18.9359, 'lake', ['pond', 'polar-night'], /Prestvannet/i, 'Prestvannet Tromsø'),
  P('oslofjord', 'Oslofjord', 'Norway', 59.8, 10.6, 'sea', ['salt', 'fjord']),
  P('trondheimsfjord', 'Trondheimsfjord', 'Norway', 63.5, 10.5, 'sea', ['salt', 'fjord']),

  // -------------------------------------------------------------- Russia and Baltic
  P('baikal-south', 'Lake Baikal, south basin', 'Russia', 52.0, 105.6, 'lake', ['huge'], /Baikal|Байкал/i, 'Lake Baikal'),
  P('baikal-north', 'Lake Baikal, north basin', 'Russia', 54.0, 108.6, 'lake', ['huge'], /Baikal|Байкал/i),
  P('olkhon', 'Olkhon Island, Lake Baikal', 'Russia', 53.15, 107.35, 'land', ['island']),
  P('ladoga', 'Lake Ladoga', 'Russia', 60.9, 31.5, 'lake', ['huge'], /Ladoga|Ладож/i, 'Lake Ladoga'),
  P('onega', 'Lake Onega', 'Russia', 61.7, 35.4, 'lake', ['huge'], /Onega|Онежск/i, 'Lake Onega'),
  P('rybinsk', 'Rybinsk Reservoir', 'Russia', 58.4, 38.5, 'lake', ['reservoir', 'huge'], /Rybinsk|Рыбинск/i, 'Rybinsk Reservoir'),
  P('neva', 'Neva River, St Petersburg', 'Russia', 59.94566, 30.31686, 'river', ['river']),
  P('yenisei', 'Yenisei River, Krasnoyarsk', 'Russia', 56.00704, 92.89089, 'river', ['river']),
  P('amur', 'Amur at Khabarovsk', 'Russia', 48.46594, 135.04688, 'river', ['river']),
  P('peipus', 'Lake Peipus', 'Estonia / Russia', 58.7, 27.5, 'lake', ['border'], /Peipus|Peipsi|Чудское|Псковско/i, 'Lake Peipus'),
  P('curonian', 'Curonian Lagoon', 'Lithuania / Russia', 55.3, 21.1, 'lake', ['border', 'lagoon'], /Kur|Курш|Curonian/i, 'Curonian Lagoon'),
  P('elgygytgyn', 'Lake Elgygytgyn, Chukotka', 'Russia', 67.49, 172.08, 'lake', ['arctic', 'date-line', 'polar-night'], /Elgygytgyn|Эльгыгытгын/i, 'Elgygytgyn'),
  P('kronotsky', 'Kronotsky Lake, Kamchatka', 'Russia', 54.75, 160.25, 'lake', ['date-line'], /Kronotsk|Кроноцк/i, 'Kronotsky Lake'),
  P('taymyr', 'Lake Taymyr', 'Russia', 74.6, 102.0, 'lake', ['arctic', 'polar-night'], /Taymyr|Таймыр/i, 'Lake Taymyr'),
  P('caspian', 'Caspian Sea', 'Caspian', 42.0, 50.5, 'sea', ['salt-lake', 'huge']),

  // -------------------------------------------------------------- Japan
  P('biwa', 'Lake Biwa', 'Japan', 35.3, 136.1, 'lake', [], /Biwa|琵琶湖/i, 'Lake Biwa'),
  P('suwa', 'Lake Suwa', 'Japan', 36.05, 138.08, 'lake', ['small'], /Suwa|諏訪湖/i, 'Lake Suwa'),
  P('toya', 'Lake Toya', 'Japan', 42.57, 140.83, 'lake', ['mountain'], /Toya|洞爺湖/i, 'Lake Toya'),
  P('akan', 'Lake Akan', 'Japan', 43.45, 144.1, 'lake', ['small'], /Akan|阿寒湖/i, 'Lake Akan'),
  P('kussharo', 'Lake Kussharo', 'Japan', 43.6, 144.33, 'lake', [], /Kussharo|屈斜路湖/i, 'Lake Kussharo'),
  P('inawashiro', 'Lake Inawashiro', 'Japan', 37.48, 140.1, 'lake', [], /Inawashiro|猪苗代湖/i, 'Lake Inawashiro'),
  P('tokyo-bay', 'Tokyo Bay', 'Japan', 35.5, 139.85, 'sea', ['salt']),

  // -------------------------------------------------------------- the Alps
  P('geneva', 'Lake Geneva', 'Alps', 46.45, 6.55, 'lake', ['border'], /Léman|Leman|Geneva|Genfer/i, 'Lake Geneva'),
  P('constance', 'Lake Constance', 'Alps', 47.6, 9.4, 'lake', ['border'], /Bodensee|Constance/i, 'Lake Constance'),
  P('zurich', 'Lake Zurich', 'Alps', 47.25, 8.65, 'lake', [], /Zürichsee|Zurich/i, 'Lake Zurich'),
  P('maggiore', 'Lago Maggiore', 'Alps', 46.0, 8.7, 'lake', ['border'], /Maggiore|Langensee/i, 'Lago Maggiore'),
  P('garda', 'Lake Garda', 'Alps', 45.65, 10.67, 'lake', [], /Garda|Benaco/i, 'Lake Garda'),
  P('st-moritz', 'St. Moritzersee', 'Alps', 46.495, 9.845, 'lake', ['small', 'mountain'], /Moritz/i, 'St. Moritzersee'),
  P('sils', 'Silsersee', 'Alps', 46.42, 9.74, 'lake', ['mountain'], /Sils|Segl/i, 'Silsersee'),
  P('annecy', 'Lac d’Annecy', 'Alps', 45.86, 6.17, 'lake', [], /Annecy/i, 'Lac d Annecy'),
  P('bled', 'Lake Bled', 'Alps', 46.363, 14.09, 'lake', ['small'], /Blejsko|Bled/i, 'Lake Bled'),
  P('hallstatt', 'Hallstätter See', 'Alps', 47.57, 13.66, 'lake', ['mountain'], /Hallstätter/i, 'Hallstätter See'),
  P('rhine-basel', 'Rhine at Basel', 'Alps', 47.56, 7.59, 'river', ['river', 'border']),
  P('danube-budapest', 'Danube at Budapest', 'Europe', 47.50005, 19.04321, 'river', ['river']),
  P('serpentine', 'The Serpentine, London', 'Europe', 51.5051, -0.1685, 'lake', ['pond'], /Serpentine/i, 'Serpentine London'),
  P('prespa', 'Lake Prespa', 'Europe', 40.92, 21.03, 'lake', ['border'], /Prespa|Преспа|Πρέσπα/i, 'Lake Prespa'),

  // ------------------------------------------------------ southern hemisphere
  P('taupo', 'Lake Taupo', 'New Zealand', -38.8, 175.9, 'lake', ['south', 'date-line'], /Taupō|Taupo/i, 'Lake Taupo'),
  P('tekapo', 'Lake Tekapo', 'New Zealand', -43.9275, 170.5225, 'lake', ['south', 'mountain'], /Tekapo|Takapō/i, 'Lake Tekapo'),
  P('te-anau', 'Lake Te Anau', 'New Zealand', -45.2176, 167.7563, 'lake', ['south'], /Te Anau/i, 'Lake Te Anau'),
  P('nahuel-huapi', 'Lago Nahuel Huapi', 'Patagonia', -40.903, -71.5562, 'lake', ['south'], /Nahuel Huapi/i, 'Lago Nahuel Huapi'),
  P('general-carrera', 'Lago General Carrera / Buenos Aires', 'Patagonia', -46.5, -72.0, 'lake', ['south', 'border'], /General Carrera|Buenos Aires|Chelenko/i, 'Lago General Carrera'),
  P('argentino', 'Lago Argentino', 'Patagonia', -50.2, -72.4, 'lake', ['south'], /Argentino/i, 'Lago Argentino'),
  P('fagnano', 'Lago Fagnano, Tierra del Fuego', 'Patagonia', -54.55, -67.7, 'lake', ['south', 'border'], /Fagnano|Kami/i, 'Lago Fagnano'),
  P('titicaca', 'Lake Titicaca', 'South America', -15.8, -69.4, 'lake', ['south', 'border', 'mountain'], /Titicaca/i, 'Lake Titicaca'),
  P('victoria', 'Lake Victoria', 'Africa', -1.0, 33.0, 'lake', ['south', 'border', 'huge', 'warm'], /Victoria|Nalubaale|Nyanza/i, 'Lake Victoria'),
  P('plata', 'Río de la Plata', 'South America', -34.8, -57.5, 'sea', ['salt', 'estuary']),

  // ------------------------------------------------------------- high Arctic
  P('hazen', 'Lake Hazen, Ellesmere Island', 'Canada', 81.8, -70.7, 'lake', ['arctic', 'polar-night'], /Hazen/i, 'Lake Hazen'),
];
