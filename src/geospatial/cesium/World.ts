import {
  Cartesian2, Cartesian3, CesiumWidget, CloudCollection, Color, Credit, ImageryLayer, Ion, JulianDate, Matrix3, Matrix4,
  NearFarScalar, PerspectiveFrustum, PointPrimitiveCollection, Rectangle, Simon1994PlanetaryPositions,
  TileMapServiceImageryProvider, Transforms, UrlTemplateImageryProvider, buildModuleUrl,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { Quality } from '../../config/settings';
import { AIRPORTS, offsetPosition } from '../../game/airport/airports';
import { DEG, clamp, smoothstep } from '../../game/physics/math';
import { createRunwayImagery } from '../imagery/RunwayImagery';
import { TerrainSource } from '../terrain/TerrainSource';

/** Offsets and directions in metres, east / north / up. */
export type Enu = [number, number, number];

const CLOUD_CELL = 7000;
const CLOUD_RADIUS = 5;

/** Owns the globe: terrain, imagery, runways, sky, sun and clouds. */
export class World {
  readonly terrain = new TerrainSource();
  readonly widget: CesiumWidget;
  /** Sun direction in the local east/north/up frame. */
  sun: Enu = [0, 0, 1];
  private readonly clouds: CloudCollection;
  private readonly lights: PointPrimitiveCollection;
  private readonly frame = new Matrix4();
  private readonly rotation = new Matrix3();
  private coverage = 0;
  private cloudDetail = 1;
  private cloudCell = '';
  private daylight = 1;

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
    scene.fog.enabled = true;

    this.widget.imageryLayers.addImageryProvider(
      new UrlTemplateImageryProvider({
        url: 'https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}',
        rectangle: Rectangle.fromDegrees(118.1, 21.8, 122.2, 26.4),
        minimumLevel: 7,
        maximumLevel: 19,
        credit: new Credit('正射影像 © 內政部國土測繪中心', true),
      }),
    );
    for (const airport of Object.values(AIRPORTS)) {
      this.widget.imageryLayers.addImageryProvider(createRunwayImagery(airport));
    }

    this.clouds = scene.primitives.add(new CloudCollection({ noiseDetail: 16 }));
    this.lights = scene.primitives.add(new PointPrimitiveCollection());
    this.addRunwayLights();
  }

  private addRunwayLights() {
    const white = Color.fromCssColorString('#fff2cc');
    const add = (lat: number, lon: number, height: number, color: Color) =>
      this.lights.add({
        position: Cartesian3.fromRadians(lon, lat, height + 0.5),
        color,
        pixelSize: 5,
        scaleByDistance: new NearFarScalar(100, 1.2, 9000, 0.35),
        translucencyByDistance: new NearFarScalar(4000, 1, 25000, 0.2),
      });
    for (const { runways } of Object.values(AIRPORTS)) {
      for (const r of runways) {
        const [a, b] = r.ends;
        const s = Math.sin(r.heading), c = Math.cos(r.heading);
        const at = (along: number, across: number, color: Color) => {
          const p = offsetPosition(a.lat, a.lon, s * along + c * across, c * along - s * across);
          add(p.lat, p.lon, a.elevation + ((b.elevation - a.elevation) * clamp(along / r.length, 0, 1)), color);
        };
        const half = r.width / 2 + 1.5;
        for (let x = 0; x <= r.length; x += 60) {
          at(x, half, white);
          at(x, -half, white);
        }
        for (let y = -half; y <= half; y += 4) {
          at(-2, y, Color.LIME);
          at(r.length + 2, y, Color.RED);
        }
      }
    }
  }

  applyQuality(q: Quality) {
    const { scene } = this.widget;
    scene.globe.maximumScreenSpaceError = q.screenSpaceError;
    scene.globe.tileCacheSize = q.tileCache;
    scene.msaaSamples = q.msaa;
    scene.highDynamicRange = q.hdr;
    if (scene.skyAtmosphere) scene.skyAtmosphere.perFragmentAtmosphere = q.hdr;
    this.cloudDetail = q.cloudDetail;
    this.cloudCell = '';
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

  setCoverage(coverage: number) {
    this.coverage = coverage;
    this.cloudCell = '';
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
    this.lights.show = local.z < Math.sin(6 * DEG);

    this.updateClouds(lat, lon);
  }

  /** Clouds come from a fixed world grid, so they stay put while the player flies past. */
  private updateClouds(lat: number, lon: number) {
    const metres = 6371000;
    const cosLat = Math.cos(24 * DEG);
    const cx = Math.floor((lon * cosLat * metres) / CLOUD_CELL);
    const cy = Math.floor((lat * metres) / CLOUD_CELL);
    const cell = `${cx}/${cy}`;
    if (cell === this.cloudCell) return;
    this.cloudCell = cell;
    this.clouds.removeAll();
    if (this.coverage === 0) return;
    for (let i = -CLOUD_RADIUS; i <= CLOUD_RADIUS; i++) {
      for (let j = -CLOUD_RADIUS; j <= CLOUD_RADIUS; j++) {
        let seed = ((cx + i) * 73856093) ^ ((cy + j) * 19349663);
        const rnd = () => {
          seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
          return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296;
        };
        rnd();
        if (rnd() > this.coverage) continue;
        const puffs = Math.max(1, Math.round((2 + rnd() * 3) * this.cloudDetail));
        const x0 = cx + i + rnd(), y0 = cy + j + rnd();
        const base = 1500 + rnd() * 500;
        for (let k = 0; k < puffs; k++) {
          const size = 1100 + rnd() * 1500;
          this.clouds.add({
            position: Cartesian3.fromRadians(
              ((x0 + (rnd() - 0.5) * 0.3) * CLOUD_CELL) / (metres * cosLat),
              ((y0 + (rnd() - 0.5) * 0.3) * CLOUD_CELL) / metres,
              base + size * 0.15,
            ),
            scale: new Cartesian2(size * 1.6, size * 0.7),
            maximumSize: new Cartesian3(20 + rnd() * 8, 11 + rnd() * 5, 12 + rnd() * 6),
            slice: 0.35 + rnd() * 0.2,
            brightness: this.daylight,
          });
        }
      }
    }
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
  }

  render() {
    // Cesium only shades day and night at planet scale, so scenery needs its own twilight.
    const daylight = 0.1 + 0.9 * smoothstep(-0.15, 0.15, this.sun[2]);
    if (Math.abs(this.daylight - daylight) > 0.005) {
      this.daylight = daylight;
      for (let i = 0; i < this.clouds.length; i++) this.clouds.get(i).brightness = daylight;
      const layers = this.widget.imageryLayers;
      for (let i = 0; i < layers.length; i++) layers.get(i).brightness = daylight;
    }
    this.widget.resize();
    this.widget.render();
  }

  get ready() {
    return this.widget.scene.globe.tilesLoaded;
  }

  destroy() {
    this.widget.destroy();
  }
}
