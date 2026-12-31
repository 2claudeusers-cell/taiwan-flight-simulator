import type { AircraftId } from '../game/aircraft/config';
import type { AirportId } from '../game/airport/airports';
import type { MissionId } from '../game/missions/missions';
import type { WeatherId } from '../game/weather/weather';

export type QualityId = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  label: string;
  /** Terrain and imagery detail; lower is sharper. */
  screenSpaceError: number;
  msaa: number;
  hdr: boolean;
  shadowMap: number;
  /** Samples per ray through the clouds, and their resolution relative to the screen. */
  cloudSteps: number;
  cloudScale: number;
  /** Bounds for dynamic resolution, relative to CSS pixels. */
  minScale: number;
  maxScale: number;
  tileCache: number;
  /** Low city buildings are drawn up to this distance (m); tall ones always are. */
  cityDetail: number;
  /** Terrain level from which the ground gets photos one step finer; null for never. Lower reaches further. */
  closePhotos: number | null;
  /** Strength of sharpening, and of the grass, stones and grit drawn on the ground close by. */
  sharpen: number;
  groundDetail: number;
}

export const QUALITY: Record<QualityId, Quality> = {
  low: { label: '低', screenSpaceError: 4, msaa: 1, hdr: false, shadowMap: 0, cloudSteps: 40, cloudScale: 0.4, minScale: 0.5, maxScale: 0.8, tileCache: 80, cityDetail: 2500, closePhotos: null, sharpen: 0, groundDetail: 0 },
  medium: { label: '中', screenSpaceError: 2.7, msaa: 2, hdr: true, shadowMap: 1536, cloudSteps: 56, cloudScale: 0.45, minScale: 0.6, maxScale: 1, tileCache: 120, cityDetail: 4000, closePhotos: 17, sharpen: 0.1, groundDetail: 0.8 },
  high: { label: '高', screenSpaceError: 2, msaa: 2, hdr: true, shadowMap: 3072, cloudSteps: 80, cloudScale: 0.5, minScale: 0.7, maxScale: 1.25, tileCache: 200, cityDetail: 6500, closePhotos: 16, sharpen: 0.14, groundDetail: 1 },
  ultra: { label: '極高', screenSpaceError: 1.4, msaa: 4, hdr: true, shadowMap: 6144, cloudSteps: 120, cloudScale: 0.7, minScale: 1.25, maxScale: 2, tileCache: 300, cityDetail: 12000, closePhotos: 14, sharpen: 0.18, groundDetail: 1 },
};

export interface FlightSettings {
  aircraft: AircraftId;
  airport: AirportId;
  /** Index into the airport's runways, and which end to start from. */
  runway: number;
  end: 0 | 1;
  start: 'runway' | 'ramp' | 'air';
  /** Airport the GPS guides to. */
  destination: AirportId | 'nearest';
  /** Taiwan local time in hours. */
  hour: number;
  weather: WeatherId;
  windFromDeg: number;
  windKt: number;
  quality: QualityId;
  /** Sound volume, 0..1. */
  volume: number;
  /** Chosen mission, or null for free flight. */
  mission: MissionId | null;
}

export const DEFAULT_SETTINGS: FlightSettings = {
  aircraft: 'swallow',
  airport: 'RCSS',
  runway: 0,
  end: 0,
  start: 'runway',
  destination: 'nearest',
  hour: 9.5,
  weather: 'few',
  windFromDeg: 90,
  windKt: 5,
  quality: 'high',
  volume: 0.7,
  mission: null,
};
