import { useState } from 'react';
import { useIntl } from 'react-intl';
import { styled } from 'styled-components';
import { Box, Button, Flex, Link, Typography } from '@strapi/design-system';

import { getTranslation } from '../../utils/getTranslation';
import { MAP_VIEW, tilesAround } from '../../utils/map-tiles';

export interface MapTiles {
  tileUrl: string;
  attribution: string;
}

const { TILE, WIDTH, HEIGHT } = MAP_VIEW;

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
