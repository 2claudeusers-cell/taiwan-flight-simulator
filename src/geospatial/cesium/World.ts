import {
  Cartesian3, CesiumWidget, Color, Credit, ImageryLayer, Ion, JulianDate, Matrix3, Matrix4,
  PerspectiveFrustum, Simon1994PlanetaryPositions,
  TileMapServiceImageryProvider, Transforms, buildModuleUrl,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { Quality } from '../../config/settings';
import { AIRPORTS, offsetPosition } from '../../game/airport/airports';
import type { AirportId } from '../../game/airport/airports';
import { City } from '../../game/city/city';
import { DEG, smoothstep } from '../../game/physics/math';
import { WEATHER, sunlight } from '../../game/weather/weather';
import type { Weather } from '../../game/weather/weather';
import { Orthophoto } from '../imagery/Orthophoto';
import { PhotoAhead, tilesAhead } from '../imagery/PhotoAhead';
import { createRunwayImagery } from '../imagery/RunwayImagery';
import { TerrainSource } from '../terrain/TerrainSource';
import { AirportBuildings } from './AirportBuildings';
import { AirportLights } from './AirportLights';
import { Atmosphere, CLOUD_PERIOD } from './Atmosphere';
import { CityBuildings } from './CityBuildings';
import { MissionGates } from './MissionGates';

/** Offsets and directions in metres, east / north / up. */
export type Enu = [number, number, number];

const EARTH_RADIUS = 6371000;
/** Radii of curvature of the ellipsoid at Taiwan's latitude (m). */
const EAST_RADIUS = 6381900, NORTH_RADIUS = 6346500;
const PHOTO_GAIN = 1.22;
/** The sky is dark enough for the moon once the sun is 9 degrees below the horizon. */
const MOONLIGHT = -Math.sin(9 * DEG);
const COS_LAT = Math.cos(24 * DEG);

/** Owns the globe: terrain, imagery, runways, sky, sun and clouds. */
export class World {
  readonly terrain = new TerrainSource();
  readonly widget: CesiumWidget;
  /** Sun direction in the local east/north/up frame. */
  sun: Enu = [0, 0, 1];
  readonly atmosphere: Atmosphere;
  readonly gates: MissionGates;
  weather: Weather = WEATHER.clear;
  private readonly lights: AirportLights;
  private readonly buildings: AirportBuildings;
  readonly city = new City();
  private readonly cityBuildings: CityBuildings;
  private dark = false;
  private readonly frame = new Matrix4();
  private readonly rotation = new Matrix3();
  private readonly photos: ImageryLayer;
  /** Sharper photos over the first ones, on nearby ground only. */
  private closePhotos: ImageryLayer | null = null;
  private readonly ahead = new PhotoAhead();
  /** Not a real value, so that the first frame sets the brightness. */
  private daylight = -1;
  /** Cloud velocity and how far the clouds have drifted: east, north. */
  private wind = [0, 0];
  private drift = [0, 0];
  private place = { lat: 0, lon: 0, alt: 0 };

  constructor(container: HTMLElement, credits: HTMLElement) {
    // No Cesium ion services are used, so no account token is needed.
    Ion.defaultAccessToken = '';
    this.widget = new CesiumWidget(container, {
      baseLayer: ImageryLayer.fromProviderAsync(
        TileMapServiceImageryProvider.fromUrl(buildModuleUrl('Assets/Textures/NaturalEarthII')), {},
      ),
      terrainProvider: this.terrain.provider,
      useDefaultRenderLoop: false,
      scene3DOnly: true,
      creditContainer: credits,
      contextOptions: { webgl: { powerPreference: 'high-performance', alpha: false } },
    });
    const { scene } = this.widget;
    scene.screenSpaceCameraController.enableInputs = false;
    scene.globe.enableLighting = true;
    scene.globe.dynamicAtmosphereLighting = true;
    scene.globe.dynamicAtmosphereLightingFromSun = true;
    scene.globe.depthTestAgainstTerrain = true;
    scene.globe.baseColor = Color.fromCssColorString('#123a55');
    // Fog still skips distant detail, but is not drawn: Cesium's own tint turns dark forest into
    // teal that looks like water. Atmosphere adds haze that matches the weather instead.
    scene.fog.enabled = true;
    scene.fog.renderable = false;
    scene.globe.showGroundAtmosphere = false;

    this.photos = this.widget.imageryLayers.addImageryProvider(new Orthophoto());
    // The photos have deep blue shadows; soften them to match the lit buildings. (Cesium's gamma
    // setting would change every layer, so it is not used.)
    this.photos.saturation = 0.8;
    for (const airport of Object.values(AIRPORTS)) {
      this.widget.imageryLayers.addImageryProvider(createRunwayImagery(airport));
    }

    this.widget.creditDisplay.addStaticCredit(new Credit(
      '機場與臺北建物圖資 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap 貢獻者</a>', true,
    ));

    this.atmosphere = new Atmosphere(scene);
    this.buildings = new AirportBuildings(scene);
    this.cityBuildings = new CityBuildings(scene, this.city);
    this.lights = new AirportLights(scene);
    this.gates = new MissionGates(scene);
  }

  applyQuality(q: Quality) {
    const { scene } = this.widget;
    scene.globe.maximumScreenSpaceError = q.screenSpaceError;
    scene.globe.tileCacheSize = q.tileCache;
    const layers = this.widget.imageryLayers;
    if (this.closePhotos) layers.remove(this.closePhotos);
    this.closePhotos = null;
    if (q.closePhotos !== null) {
      this.closePhotos = new ImageryLayer(new Orthophoto(true), { minimumTerrainLevel: q.closePhotos });
      this.closePhotos.saturation = this.photos.saturation;
      // Below the runways, which are painted over the photos.
      layers.add(this.closePhotos, layers.indexOf(this.photos) + 1);
    }
    this.daylight = -1;
    scene.msaaSamples = q.msaa;
    scene.highDynamicRange = q.hdr;
    if (scene.skyAtmosphere) scene.skyAtmosphere.perFragmentAtmosphere = q.hdr;
    this.cityBuildings.detail = q.cityDetail;
    this.atmosphere.setQuality(q.cloudSteps, q.cloudScale, q.sharpen, q.groundDetail);
  }

  /** Render resolution relative to CSS pixels. */
  setResolution(scale: number) {
    this.widget.resolutionScale = scale;
  }

  setTime(hour: number) {
    // Taiwan is UTC+8 all year.
    const now = new Date();
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 8 * 3600e3;
    JulianDate.fromDate(new Date(midnight + hour * 3600e3), this.widget.clock.currentTime);
  }

  /** Wind direction in radians (blowing from) and speed in m/s; clouds drift with it. */
  setWeather(weather: Weather, windFrom: number, windSpeed: number) {
    this.weather = weather;
    this.atmosphere.setWeather(weather);
    this.wind = [-Math.sin(windFrom) * windSpeed, -Math.cos(windFrom) * windSpeed];
  }

  /** Shows the way to the runway; an empty path clears it. */
  setRoute(airport: AirportId, path: number[]) {
    this.lights.setRoute(airport, path);
  }

  /** Moves the local frame to the aircraft and updates everything that depends on it. */
  update(lat: number, lon: number, alt: number, dt: number) {
    const time = this.widget.clock.currentTime;
    JulianDate.addSeconds(time, dt, time);
    Transforms.eastNorthUpToFixedFrame(Cartesian3.fromRadians(lon, lat, alt), undefined, this.frame);
    Matrix4.getMatrix3(this.frame, this.rotation);

    const sun = Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(time);
    const toFixed = Transforms.computeTemeToPseudoFixedMatrix(time)!;
    Matrix3.multiplyByVector(toFixed, sun, sun);
    Cartesian3.normalize(sun, sun);
    const local = Matrix3.multiplyByVector(Matrix3.transpose(this.rotation, new Matrix3()), sun, new Cartesian3());
    this.sun = [local.x, local.y, local.z];
    // Cesium paints the unlit side of the moon black, which daylight would hide.
    const { moon } = this.widget.scene;
    if (moon) moon.show = local.z < MOONLIGHT;
    this.dark = local.z < Math.sin(6 * DEG) || this.weather.visibility < 8000;

    this.place = { lat, lon, alt };
    this.city.approach(lat, lon);
    for (const i of [0, 1]) this.drift[i] = (this.drift[i] + this.wind[i] * dt) % CLOUD_PERIOD;
  }

  /** Loads scenery that the aircraft will reach in a few seconds. Velocity north and east (m/s), height above ground (m). */
  lookAhead(lat: number, lon: number, north: number, east: number, height: number) {
    const { camera, canvas } = this.widget;
    const pixel = (2 * Math.tan((camera.frustum as PerspectiveFrustum).fovy! / 2)) / Math.max(1, canvas.height);
    this.ahead.want(tilesAhead(lat, lon, north, east, height, pixel));
    const later = offsetPosition(lat, lon, east * 25, north * 25);
    void this.terrain.prime(later.lat, later.lon);
  }

  /** Places the camera using offsets from the aircraft in the local frame. */
  setCamera(offset: Enu, direction: Enu, up: Enu, verticalFov: number, near: number) {
    const { camera, canvas } = this.widget;
    const dir = (v: Enu) => Matrix3.multiplyByVector(this.rotation, new Cartesian3(...v), new Cartesian3());
    camera.setView({
      destination: Matrix4.multiplyByPoint(this.frame, new Cartesian3(...offset), new Cartesian3()),
      orientation: { direction: dir(direction), up: dir(up) },
    });
    const frustum = camera.frustum as PerspectiveFrustum;
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    // Cesium's fov applies to the longer side of the screen.
    frustum.fov = aspect > 1 ? 2 * Math.atan(Math.tan(verticalFov / 2) * aspect) : verticalFov;
    frustum.aspectRatio = aspect;
    frustum.near = near;
    // The cloud pattern is fixed to the ground (plus wind drift), whatever the local frame does.
    const { lat, lon, alt } = this.place;
    this.atmosphere.update(
      this.sun, lon * COS_LAT * EARTH_RADIUS + offset[0] - this.drift[0], lat * EARTH_RADIUS + offset[1] - this.drift[1], alt + offset[2],
      direction, up, Math.tan(verticalFov / 2) * aspect, Math.tan(verticalFov / 2),
    );
    const eye = offsetPosition(lat, lon, offset[0], offset[1]);
    // Metres as Cesium's ellipsoid has them, so that the ground pattern does not slide under the camera.
    const parallel = Math.cos(Math.round(lat / DEG * 5) / 5 * DEG);
    this.atmosphere.setGround(lon * parallel * EAST_RADIUS + offset[0], lat * NORTH_RADIUS + offset[1]);
    this.lights.update(this.dark, eye.lat, eye.lon, alt + offset[2]);
    this.cityBuildings.update(eye.lat, eye.lon, this.weather.visibility, this.dark);
  }

  render() {
    // Cesium only shades day and night at planet scale, so scenery needs its own twilight.
    // Under a closed deck the ground also loses the direct sun.
    const gloom = 0.55 + 0.45 * sunlight(this.weather, this.place.alt);
    const daylight = (0.1 + 0.9 * smoothstep(-0.15, 0.15, this.sun[2])) * gloom;
    if (Math.abs(this.daylight - daylight) > 0.005) {
      this.daylight = daylight;
      const layers = this.widget.imageryLayers;
      // Less contrast lifts the shadows, which only daylight does.
      for (let i = 0; i < layers.length; i++) {
        const layer = layers.get(i), photo = layer === this.photos || layer === this.closePhotos;
        if (photo) layer.contrast = 1 - 0.12 * daylight;
        layer.brightness = daylight * (photo ? PHOTO_GAIN : 1);
      }
    }
    const direct = sunlight(this.weather, 0) * smoothstep(-0.02, 0.1, this.sun[2]);
    const night = 1 - smoothstep(-0.05, 0.12, this.sun[2]);
    this.buildings.setLight(daylight, direct, night);
    this.cityBuildings.setLight(daylight, direct, night);
    this.widget.resize();
    this.widget.render();
  }

  /** While the loading screen is up, scenery may take longer per frame. */
  set loading(on: boolean) {
    this.cityBuildings.loading = on;
  }

  get ready() {
    return this.widget.scene.globe.tilesLoaded && this.cityBuildings.settled(this.place.lat, this.place.lon);
  }

  destroy() {
    this.ahead.destroy();
    this.widget.destroy();
  }
}
