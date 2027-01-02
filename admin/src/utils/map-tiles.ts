/** Static slippy-map tiles for the address pin in the submission view. */

export const MAP_VIEW = { TILE: 256, ZOOM: 16, WIDTH: 512, HEIGHT: 256 } as const;
const { TILE, ZOOM, WIDTH, HEIGHT } = MAP_VIEW;
/** Web Mercator cannot show the poles; beyond this latitude y runs to infinity. */
const MAX_LAT = 85.05112878;

/** Pixel position of a point on the Web Mercator ("slippy map") grid at `zoom`. */
export const toWorldPixel = (lat: number, lng: number, zoom: number) => {
  const size = TILE * 2 ** zoom;
  const rad = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180;
  return {
    x: ((lng + 180) / 360) * size,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * size,
  };
};

/** The tiles (with their offset in the viewport) that cover a WIDTH×HEIGHT view centred on the point. */
export const tilesAround = (lat: number, lng: number, tileUrl: string) => {
  const center = toWorldPixel(lat, lng, ZOOM);
  const left = center.x - WIDTH / 2;
  const top = center.y - HEIGHT / 2;
  const count = 2 ** ZOOM;
  const tiles: Array<{ src: string; x: number; y: number }> = [];
  for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + HEIGHT) / TILE); ty += 1) {
    if (ty < 0 || ty >= count) continue;
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + WIDTH) / TILE); tx += 1) {
      const wrapped = ((tx % count) + count) % count;
      const src = tileUrl
        .replace('{z}', String(ZOOM))
        .replace('{x}', String(wrapped))
        .replace('{y}', String(ty))
        .replace('{s}', 'a')
        .replace('{r}', '');
      tiles.push({ src, x: tx * TILE - left, y: ty * TILE - top });
    }
  }
  return tiles;
};
