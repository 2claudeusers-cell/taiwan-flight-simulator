import type { AircraftId } from '../game/aircraft/config';
import type { AirportId } from '../game/airport/airports';

export type QualityId = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  label: string;
  /** Terrain and imagery detail; lower is sharper. */
  screenSpaceError: number;
  msaa: number;
  hdr: boolean;
  shadowMap: number;
  cloudDetail: number;
  /** Bounds for dynamic resolution, relative to CSS pixels. */
  minScale: number;
  maxScale: number;
  tileCache: number;
}

export const QUALITY: Record<QualityId, Quality> = {
  low: { label: '低', screenSpaceError: 4, msaa: 1, hdr: false, shadowMap: 0, cloudDetail: 0.4, minScale: 0.5, maxScale: 0.8, tileCache: 80 },
  medium: { label: '中', screenSpaceError: 2.7, msaa: 2, hdr: true, shadowMap: 1024, cloudDetail: 0.7, minScale: 0.6, maxScale: 1, tileCache: 120 },
  high: { label: '高', screenSpaceError: 2, msaa: 2, hdr: true, shadowMap: 2048, cloudDetail: 1, minScale: 0.7, maxScale: 1.25, tileCache: 200 },
  ultra: { label: '極高', screenSpaceError: 1.4, msaa: 4, hdr: true, shadowMap: 4096, cloudDetail: 1.4, minScale: 0.85, maxScale: 2, tileCache: 300 },
};

export type SkyId = 'clear' | 'few' | 'scattered';

export const SKY: Record<SkyId, { label: string; coverage: number }> = {
  clear: { label: '晴朗無雲', coverage: 0 },
  few: { label: '少雲', coverage: 0.25 },
  scattered: { label: '疏雲', coverage: 0.55 },
};

export interface FlightSettings {
  aircraft: AircraftId;
  airport: AirportId;
  /** Index into the airport's runways, and which end to start from. */
  runway: number;
  end: 0 | 1;
  start: 'runway' | 'air';
  /** Airport the GPS guides to. */
  destination: AirportId | 'nearest';
  /** Taiwan local time in hours. */
  hour: number;
  sky: SkyId;
  windFromDeg: number;
  windKt: number;
  quality: QualityId;
}

export const DEFAULT_SETTINGS: FlightSettings = {
  aircraft: 'swallow',
  airport: 'RCSS',
  runway: 0,
  end: 0,
  start: 'runway',
  destination: 'nearest',
  hour: 9.5,
  sky: 'few',
  windFromDeg: 90,
  windKt: 5,
  quality: 'high',
};
