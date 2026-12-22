// The colours of the map tiles: water stays blue, and everything else turns to a light grey, so the
// lakes are what a person sees. OpenStreetMap's own water, #aad3df, is close to the ice blue of the page.

/** How much of the colour is taken out of land, roads and labels, then how much white is laid over them. */
const LAND = { grey: 0.85, white: 0.35 } as const;
/** White laid over water, so the lake that is chosen, in full ice blue, stands out from the rest. */
const WATER_WHITE = 0.2;
/** Forests and parks go most of the way to the land around them: on a map of a large area they are grey blocks that say nothing. */
const GREEN = { full: 20, fade: 0.7, land: 247 } as const;
/** How far blue is over red in OpenStreetMap's water. A pixel with this much counts as water in full. */
const WATER_BLUE = 53;

/** Recolours RGBA pixels in place. */
export function quietPixels(px: Uint8ClampedArray): void {
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    // Edges between land and water are a mix of both, so the change is a mix too.
    const water = b >= g ? Math.min(1, Math.max(0, (b - r) / WATER_BLUE)) : 0;
    const grey = 0.299 * r + 0.587 * g + 0.114 * b;
    const green = Math.min(1, Math.max(0, (g - Math.max(r, b)) / GREEN.full)) * GREEN.fade;
    for (let k = 0; k < 3; k++) {
      const c = px[i + k];
      const quiet = (c + (grey - c) * LAND.grey) * (1 - LAND.white) + 255 * LAND.white;
      const land = quiet + (GREEN.land - quiet) * green;
      const lake = c * (1 - WATER_WHITE) + 255 * WATER_WHITE;
      px[i + k] = land + (lake - land) * water;
    }
  }
}

/** OpenStreetMap's land, #f2efe9, as the tiles show it: under a tile that has not come yet, so the gap never looks like water. */
export const LAND_COLOR = ((): string => {
  const px = new Uint8ClampedArray([242, 239, 233, 255]);
  quietPixels(px);
  return `rgb(${px[0]}, ${px[1]}, ${px[2]})`;
})();

/** The tile in quiet colours. If the browser does not let the page read the pixels, the tile as it came. */
export function quietTile(img: HTMLImageElement): HTMLImageElement | HTMLCanvasElement {
  try {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    quietPixels(data.data);
    ctx.putImageData(data, 0, 0);
    return c;
  } catch {
    return img;
  }
}
