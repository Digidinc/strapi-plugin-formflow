import { useState } from 'react';
import { useIntl } from 'react-intl';
import { styled } from 'styled-components';
import { Box, Button, Flex, Link, Typography } from '@strapi/design-system';

import { getTranslation } from '../../utils/getTranslation';

export interface MapTiles {
  tileUrl: string;
  attribution: string;
}

const TILE = 256;
const ZOOM = 16;
const WIDTH = 512;
const HEIGHT = 256;

/** Pixel position of a point on the Web Mercator ("slippy map") grid at `zoom`. */
export const toWorldPixel = (lat: number, lng: number, zoom: number) => {
  const size = TILE * 2 ** zoom;
  const rad = (lat * Math.PI) / 180;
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

const Viewport = styled(Box)`
  position: relative;
  overflow: hidden;
  width: 100%;
  max-width: ${WIDTH}px;
  height: ${HEIGHT}px;
`;

// Full-size tile layer centred in the (possibly narrower) viewport, so the pin stays on the point.
const Layer = styled.div`
  position: absolute;
  left: 50%;
  top: 0;
  width: ${WIDTH}px;
  height: ${HEIGHT}px;
  margin-left: -${WIDTH / 2}px;
  img {
    position: absolute;
    width: ${TILE}px;
    height: ${TILE}px;
  }
`;

const Pin = styled.span`
  position: absolute;
  left: 50%;
  top: 50%;
  width: 16px;
  height: 16px;
  margin: -8px 0 0 -8px;
  border-radius: 50%;
  background: #4945ff;
  border: 3px solid #fff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4);
`;

const attributionText = (html: string) =>
  new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';

/**
 * Coordinates of an address-field pin, a link to openstreetmap.org and, on
 * click, a static map. Nothing is fetched from a tile server until then.
 */
export const AddressLocation = ({
  lat,
  lng,
  tiles,
}: {
  lat: number;
  lng: number;
  tiles?: MapTiles;
}) => {
  const { formatMessage } = useIntl();
  const [show, setShow] = useState(false);
  const osmUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;

  return (
    <Flex direction="column" alignItems="flex-start" gap={2} marginTop={1}>
      <Typography variant="pi" textColor="neutral600">
        {lat.toFixed(6)}, {lng.toFixed(6)}
      </Typography>
      <Flex gap={3}>
        {tiles?.tileUrl && !show ? (
          <Button variant="tertiary" size="S" onClick={() => setShow(true)}>
            {formatMessage({
              id: getTranslation('submission.addressMap.show'),
              defaultMessage: 'Show map',
            })}
          </Button>
        ) : null}
        <Link href={osmUrl} isExternal>
          {formatMessage({
            id: getTranslation('submission.addressMap.open'),
            defaultMessage: 'Open in OpenStreetMap',
          })}
        </Link>
      </Flex>
      {show && tiles?.tileUrl ? (
        <Box width="100%">
          <Viewport hasRadius background="neutral150">
            <Layer>
              {tilesAround(lat, lng, tiles.tileUrl).map((tile) => (
                <img key={tile.src} src={tile.src} alt="" style={{ left: tile.x, top: tile.y }} />
              ))}
            </Layer>
            <Pin role="img" aria-label={`${lat.toFixed(6)}, ${lng.toFixed(6)}`} />
          </Viewport>
          <Typography variant="pi" textColor="neutral500">
            {attributionText(tiles.attribution)}
          </Typography>
        </Box>
      ) : null}
    </Flex>
  );
};
