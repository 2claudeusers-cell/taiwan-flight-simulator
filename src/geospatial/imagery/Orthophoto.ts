import { Credit, Rectangle, RequestState, UrlTemplateImageryProvider } from 'cesium';
import type { ImageryTypes, Request } from 'cesium';

/** Up to this level the service shows satellite pictures with a strong teal cast; closer up it has aerial photos. */
const TINTED_LEVEL = 13;
/** About 14 cm per pixel. */
export const FINEST_PHOTO = 20;
const SERVICE = 'https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/';
/** Address of a tile given as level/y/x; the same text the globe asks for, so that both share the cache. */
export const photoUrl = (tile: string) => SERVICE + tile;
/** Seconds to wait before each new try for a picture. */
const RETRY_AFTER = [1, 3, 8];
/** The flat colour the service uses for open sea at every level. */
const SEA = [24, 60, 74];

/** Moves the teal of the distant pictures to the greens and greys of the aerial photos. The sea is left alone. */
export function removeTealCast(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const fromSea = Math.abs(r - SEA[0]) + Math.abs(g - SEA[1]) + Math.abs(b - SEA[2]);
    const w = Math.min(1, Math.max(0, (fromSea - 10) / 16));
    if (w === 0) continue;
    if (g > r) data[i + 1] = g - w * 0.42 * (g - r);
    if (b > r) data[i + 2] = b - w * 0.85 * (b - r);
  }
}

/** Orthophotos of the National Land Surveying and Mapping Center, corrected for display only. */
export class Orthophoto extends UrlTemplateImageryProvider {
  /** `finer` makes the globe choose one level more detail than the terrain tile would normally get. */
  constructor(finer = false) {
    super({
      url: photoUrl('{z}/{y}/{x}'),
      rectangle: Rectangle.fromDegrees(118.1, 21.8, 122.2, 26.4),
      minimumLevel: 7,
      maximumLevel: FINEST_PHOTO,
      // The globe picks the level from the size of a pixel. The pictures really have 256 pixels.
      tileWidth: finer ? 128 : 256,
      tileHeight: finer ? 128 : 256,
      credit: new Credit('正射影像 © 內政部國土測繪中心', true),
    });
  }

  /** Without another try, one lost connection would leave that ground blurred for good. */
  private async again(x: number, y: number, level: number, error: unknown): Promise<ImageryTypes> {
    for (const seconds of RETRY_AFTER) {
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      try {
        return (await super.requestImage(x, y, level))!;
      } catch (e) {
        error = e;
      }
    }
    throw error;
  }

  override requestImage(x: number, y: number, level: number, request?: Request): Promise<ImageryTypes> | undefined {
    const image = super.requestImage(x, y, level, request)?.catch((error: unknown) => {
      // The globe cancels what has left the view.
      if (request?.state === RequestState.CANCELLED) throw error;
      return this.again(x, y, level, error);
    });
    if (!image || level > TINTED_LEVEL) return image;
    return image.then((source) => {
      const { width, height } = source as ImageBitmap;
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(source as ImageBitmap, 0, 0);
      const pixels = ctx.getImageData(0, 0, width, height);
      removeTealCast(pixels.data);
      ctx.putImageData(pixels, 0, 0);
      // The same kind of object as before, so that Cesium treats its orientation the same way.
      return canvas.transferToImageBitmap();
    });
  }
}
