// @ts-expect-error Exported by Cesium but missing from its type definitions.
import { Sampler, Texture, TextureWrap } from 'cesium';
import { Cartesian2, Cartesian3, Cartesian4, PostProcessStage, PostProcessStageComposite } from 'cesium';
import type { Scene } from 'cesium';
import { clamp, smoothstep } from '../../game/physics/math';
import { WEATHER, sunlight } from '../../game/weather/weather';
import type { Weather } from '../../game/weather/weather';
import type { Enu } from './World';

/** Size of one noise cell (m). The pattern repeats after 256 cells, about 435 km. */
const CELL = 1700;
export const CLOUD_PERIOD = CELL * 256;
/** The ground pattern repeats after this distance (m): 256 cells of its largest patches. */
const GROUND_PERIOD = 128 * 256;
/** Light scattered by clean air (1/m); makes distant hills fade into blue even on the clearest day. */
const CLEAN_AIR = 1.1e-5;

type Rgb = [number, number, number];
const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale3 = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];

/** Display colours of haze, lit cloud and shaded cloud for a sun height (sine of elevation). */
export function skyColours(w: Weather, sunZ: number, alt: number) {
  const day = smoothstep(-0.16, 0.16, sunZ);
  const warm = smoothstep(-0.14, -0.02, sunZ) * (1 - smoothstep(0.04, 0.32, sunZ));
  const direct = sunlight(w, alt);
  const grey = clamp(1 - direct + smoothstep(12000, 3000, w.visibility), 0, 1);
  const light = 0.035 + 0.965 * day;
  const clearHaze = mix3([0.7, 0.81, 0.92], [0.95, 0.7, 0.52], warm * 0.75);
  const greyHaze = mix3([0.7, 0.73, 0.76], [0.74, 0.65, 0.61], warm * 0.5);
  return {
    warm,
    haze: scale3(mix3(clearHaze, greyHaze, grey), light * (1 - 0.18 * (1 - direct))),
    lit: scale3(mix3([1, 0.99, 0.97], [1, 0.74, 0.52], warm), light),
    shade: scale3(mix3([0.64, 0.7, 0.79], [0.52, 0.45, 0.5], warm), light * (w.rain > 0 ? 0.72 : 1)),
  };
}

// Cesium's shader preprocessor fails on one-line block comments, so the GLSL below uses // only.
const COMMON = `
uniform sampler2D depthTexture;
uniform sampler2D uNoise;
uniform vec3 uRight, uUp, uDir, uSun, uHaze;
uniform vec2 uOrigin;
uniform vec4 uCloud;   // base, top, threshold, extinction
uniform vec4 uAir;     // camera height, haze extinction at sea level, haze height, share of haze on the sky
in vec2 v_textureCoordinates;

const float FAR = 45000.0;
const float SKY = 150000.0;

// Distance along the view ray to the scene; negative for sky.
float sceneDistance(vec3 ray) {
  float raw = texture(depthTexture, v_textureCoordinates).r;
  if (raw >= 1.0) return -1.0;
  float near = czm_currentFrustum.x, far = czm_currentFrustum.y;
#ifdef LOG_DEPTH
  float eye = pow(2.0, raw * czm_log2FarDepthFromNearPlusOne) - 1.0 + near;
#else
  float eye = near * far / (far - raw * (far - near));
#endif
  return eye * length(ray);
}

vec3 viewRay() {
  vec2 ndc = v_textureCoordinates * 2.0 - 1.0;
  return uDir + ndc.x * uRight + ndc.y * uUp;
}

// Haze thins with height; this is the exact integral along a straight ray.
float hazeTransmittance(float dz, float t) {
  float k = dz * t / uAir.z;
  float path = abs(k) < 1e-3 ? t : t * (1.0 - exp(min(-k, 40.0))) / k;
  return exp(-min(uAir.y * exp(-max(uAir.x, 0.0) / uAir.z) * path, 40.0));
}

// 3D value noise from one 2D fetch: green holds the next slice of red.
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = i.xy + vec2(37.0, 239.0) * i.z + f.xy;
  vec2 rg = textureLod(uNoise, (uv + 0.5) / 256.0, 0.0).rg;
  return mix(rg.x, rg.y, f.z);
}

// How far inside a cloud a point is: positive inside, more negative the further away.
// The octaves are turned against each other by whole-number matrices, which hides the square
// grid of the noise and still repeats exactly with the cloud pattern.
float cloudField(vec3 q, float fine) {
  float h = clamp((q.z - uCloud.x) / (uCloud.y - uCloud.x), 0.0, 1.0);
  vec3 p = q / ${CELL.toFixed(1)};
  float n = 0.58 * noise(p) + 0.27 * noise(vec3(3.0 * p.x - p.y, p.x + 3.0 * p.y, 3.2 * p.z));
  // Threshold rises towards the top and at the very base: flat bottoms, rounded heads.
  float edge = uCloud.z + 0.24 * h * h + 0.3 * (1.0 - smoothstep(0.0, 0.12, h));
  float f = n + 0.075 - edge;
  if (fine <= 0.0 || f < -0.12) return f;
  // Folded noise gives the round lumps and sharp creases of cumulus.
  float a = abs(2.0 * noise(vec3(7.0 * p.x - 4.0 * p.y, 4.0 * p.x + 7.0 * p.y, 8.0 * p.z)) - 1.0);
  float b = abs(2.0 * noise(vec3(15.0 * p.x - 11.0 * p.y, 11.0 * p.x + 15.0 * p.y, 19.0 * p.z)) - 1.0);
  return f + fine * (0.17 * a + 0.09 * b - 0.09);
}

float cloudDensity(vec3 q, float fine) {
  float d = clamp(cloudField(q, fine) * 6.0, 0.0, 1.0);
  return d * (0.4 + 0.6 * d);
}
`;

const cloudShader = (steps: number) => `${COMMON}
uniform vec3 uLit, uShade;

void main() {
  out_FragColor = vec4(0.0);
  if (uCloud.z >= 1.0) return;
  vec3 ray = viewRay();
  vec3 d = normalize(ray);
  float dz = abs(d.z) < 1e-4 ? 1e-4 : d.z;
  float ta = (uCloud.x - uAir.x) / dz, tb = (uCloud.y - uAir.x) / dz;
  float scene = sceneDistance(ray);
  float t = max(0.0, min(ta, tb));
  float end = min(max(ta, tb), scene < 0.0 ? FAR : min(scene, FAR));
  if (t >= end) return;

  vec3 sun = normalize(vec3(uSun.xy, max(uSun.z, 0.08)));
  float towards = pow(max(dot(d, sun), 0.0), 6.0);
  // Interleaved gradient noise hides the steps between samples; any 3 x 3 block averages it out.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  t += max(35.0, t * 0.02) * jitter;
  float before = t;
  bool inside = false;
  vec3 sum = vec3(0.0);
  float through = 1.0;
  for (int i = 0; i < ${steps}; i++) {
    if (t >= end || through < 0.02) break;
    float fine = 1.0 - smoothstep(7000.0, 17000.0, t);
    float f = cloudField(vec3(uOrigin + d.xy * t, uAir.x + d.z * t), fine);
    if (f <= 0.0) {
      // The further from a cloud, the longer the stride.
      inside = false;
      before = t;
      t += clamp(-f * 1500.0, max(35.0, t * 0.02), max(180.0, t * 0.07));
      continue;
    }
    if (!inside) {
      // Just entered: halve the interval to put the edge where it belongs.
      inside = true;
      float a = before, b = t;
      for (int k = 0; k < 3; k++) {
        float m = 0.5 * (a + b);
        if (cloudField(vec3(uOrigin + d.xy * m, uAir.x + d.z * m), fine) > 0.0) b = m; else a = m;
      }
      t = b;
    }
    float stepSize = max(38.0, t * 0.012);
    vec3 q = vec3(uOrigin + d.xy * t, uAir.x + d.z * t);
    float density = cloudDensity(q, fine);
    float depth = cloudDensity(q + sun * 60.0, fine) * 0.6 + cloudDensity(q + sun * 170.0, 0.0) * 1.0 + cloudDensity(q + sun * 400.0, 0.0) * 1.2;
    float h = (q.z - uCloud.x) / (uCloud.y - uCloud.x);
    vec3 colour = mix(uShade * (0.7 + 0.4 * h), uLit * (1.0 + 0.25 * towards), exp(-1.25 * depth));
    colour = mix(uHaze, colour, hazeTransmittance(dz, t));
    float a = (1.0 - exp(-density * uCloud.w * stepSize)) * (1.0 - smoothstep(0.65 * FAR, FAR, t));
    sum += through * a * colour;
    through *= 1.0 - a;
    before = t;
    t += stepSize;
  }
  out_FragColor = vec4(sum, 1.0 - through);
}`;

/** Averages whole 3 x 3 blocks of cloud pixels, which removes the sampling pattern completely. */
const SOFTEN = `
uniform sampler2D uClouds;
void main() {
  ivec2 size = textureSize(uClouds, 0), at = ivec2(gl_FragCoord.xy);
  vec4 sum = vec4(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) sum += texelFetch(uClouds, clamp(at + ivec2(x, y), ivec2(0), size - 1), 0);
  out_FragColor = sum / 9.0;
}`;

const COMPOSITE = `${COMMON}
uniform vec2 uGround;
// Smooth random value per square metre grid cell on the ground.
float patches(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoise, (i + f + 0.5) / 256.0, 0.0).r - 0.5;
}

// Uneven growth, wear and dirt that aerial photos are too coarse to show. Each size of patch
// disappears before it gets smaller than a few pixels, so nothing flickers.
vec3 groundDetail(vec3 c, vec3 d, float dist) {
  vec2 g = uGround + d.xy * dist;
  float pixel = dist * 2.0 * length(uUp) / czm_viewport.w / sqrt(max(abs(d.z), 0.02));
  float lum = dot(c, vec3(0.3, 0.6, 0.1));
  float green = smoothstep(0.05, 0.2, (c.g - 0.5 * (c.r + c.b)) / (lum + 0.02));
  float broad = patches(g / 128.0) * (1.0 - smoothstep(20.0, 60.0, pixel));
  float middle = patches(g / 16.0 + 31.0) * (1.0 - smoothstep(2.5, 7.0, pixel));
  float small = patches(g / 2.0 + 77.0) * (1.0 - smoothstep(0.35, 0.9, pixel));
  float grain = patches(g / 0.25 + 13.0) * (1.0 - smoothstep(0.04, 0.12, pixel));
  float v = mix(0.08 * broad + 0.08 * middle + 0.04 * small + 0.08 * grain, 0.34 * broad + 0.34 * middle + 0.34 * small + 0.4 * grain, green);
  c *= 1.0 + v;
  // Drier and lusher patches.
  float dry = green * (0.5 * broad + 0.35 * middle);
  return c * vec3(1.0 + 0.45 * dry, 1.0 + 0.1 * dry, 1.0 - 0.25 * dry);
}
uniform sampler2D colorTexture;
uniform sampler2D uClouds;

void main() {
  vec3 ray = viewRay();
  vec3 d = normalize(ray);
  float dist = sceneDistance(ray);
  vec3 colour = texture(colorTexture, v_textureCoordinates).rgb;
  bool sky = dist < 0.0;

  if (!sky && dist < 9000.0) colour = groundDetail(colour, d, dist);

  // Shadows of separate clouds on the ground, traced towards the sun.
  if (!sky && dist < FAR && uCloud.z < 0.9 && uCloud.z > 0.36 && uSun.z > 0.06) {
    float ground = uAir.x + d.z * dist;
    float middle = mix(uCloud.x, uCloud.y, 0.3);
    if (ground < uCloud.x) {
      vec2 at = uOrigin + d.xy * dist + uSun.xy / uSun.z * (middle - ground);
      float shade = cloudDensity(vec3(at, middle), 0.0);
      colour *= 1.0 - 0.42 * shade * smoothstep(0.06, 0.25, uSun.z) * (1.0 - smoothstep(0.6 * FAR, FAR, dist));
    }
  }

  float clear = hazeTransmittance(d.z, sky ? SKY : dist);
  if (sky) clear = mix(1.0, clear, uAir.w);
  vec3 haze = uHaze * (1.0 + 0.2 * pow(max(dot(d, uSun), 0.0), 8.0));
  colour = mix(haze, colour, clear);

  vec4 cloud = texture(uClouds, v_textureCoordinates);
  out_FragColor = vec4(colour * (1.0 - cloud.a) + cloud.rgb, 1.0);
}`;

/** Tiling random texture; green is red shifted by one noise slice. */
function noiseTexture(scene: Scene): unknown {
  const size = 256;
  const values = new Uint8Array(size * size);
  let seed = 20261;
  for (let i = 0; i < values.length; i++) {
    seed = (seed * 16807) % 2147483647;
    values[i] = (seed >> 8) & 255;
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 4;
      data[k] = values[y * size + x];
      data[k + 1] = values[((y + 239) % size) * size + ((x + 37) % size)];
      data[k + 3] = 255;
    }
  }
  return new Texture({
    context: (scene as unknown as { context: unknown }).context,
    source: { width: size, height: size, arrayBufferView: data },
    flipY: false,
    sampler: new Sampler({ wrapS: TextureWrap.REPEAT, wrapT: TextureWrap.REPEAT }),
  });
}

/** Volumetric clouds, haze and fog, drawn over the finished globe using its depth. */
export class Atmosphere {
  private weather: Weather = WEATHER.clear;
  private stage: PostProcessStageComposite | null = null;
  private readonly noise: unknown;
  private readonly right = new Cartesian3();
  private readonly up = new Cartesian3();
  private readonly dir = new Cartesian3();
  private readonly sun = new Cartesian3(0, 0, 1);
  private readonly haze = new Cartesian3();
  private readonly lit = new Cartesian3();
  private readonly shade = new Cartesian3();
  private readonly origin = new Cartesian2();
  private readonly ground = new Cartesian2();
  private readonly cloud = new Cartesian4();
  private readonly air = new Cartesian4();

  constructor(private readonly scene: Scene) {
    this.noise = noiseTexture(scene);
  }

  /** `steps` samples along each ray; `resolution` relative to the screen. */
  setQuality(steps: number, resolution: number) {
    if (this.stage) this.scene.postProcessStages.remove(this.stage);
    const shared = {
      uNoise: () => this.noise,
      uRight: () => this.right, uUp: () => this.up, uDir: () => this.dir, uSun: () => this.sun, uHaze: () => this.haze,
      uOrigin: () => this.origin, uCloud: () => this.cloud, uAir: () => this.air,
    };
    this.stage = new PostProcessStageComposite({
      name: 'tfs_atmosphere',
      inputPreviousStageTexture: false,
      stages: [
        new PostProcessStage({
          name: 'tfs_clouds',
          fragmentShader: cloudShader(steps),
          textureScale: resolution,
          uniforms: { ...shared, uLit: () => this.lit, uShade: () => this.shade },
        }),
        new PostProcessStage({ name: 'tfs_soften', fragmentShader: SOFTEN, textureScale: resolution, uniforms: { uClouds: 'tfs_clouds' } }),
        new PostProcessStage({
          name: 'tfs_haze', fragmentShader: COMPOSITE, uniforms: { ...shared, uGround: () => this.ground, uClouds: 'tfs_soften' },
        }),
      ],
    });
    this.scene.postProcessStages.add(this.stage);
  }

  setWeather(weather: Weather) {
    this.weather = weather;
  }

  /** Colour of the haze as shown on screen, 0..1. */
  get hazeColour(): Rgb {
    return [this.haze.x, this.haze.y, this.haze.z];
  }

  /** Position of the camera on the grid of the ground pattern (m). */
  setGround(east: number, north: number) {
    const wrap = (v: number) => ((v % GROUND_PERIOD) + GROUND_PERIOD) % GROUND_PERIOD;
    this.ground.x = wrap(east);
    this.ground.y = wrap(north);
  }

  /** Camera in the local east/north/up frame; `east` and `north` locate it on the cloud grid (m). */
  update(sun: Enu, east: number, north: number, alt: number, direction: Enu, up: Enu, tanX: number, tanY: number) {
    const w = this.weather;
    Cartesian3.fromElements(...direction, this.dir);
    Cartesian3.fromElements(...up, this.up);
    Cartesian3.cross(this.dir, this.up, this.right);
    Cartesian3.multiplyByScalar(this.right, tanX, this.right);
    Cartesian3.multiplyByScalar(this.up, tanY, this.up);
    Cartesian3.fromElements(...sun, this.sun);
    const wrap = (v: number) => ((v % CLOUD_PERIOD) + CLOUD_PERIOD) % CLOUD_PERIOD;
    this.origin.x = wrap(east);
    this.origin.y = wrap(north);

    const { haze, lit, shade, warm } = skyColours(w, sun[2], alt);
    Cartesian3.fromElements(...haze, this.haze);
    Cartesian3.fromElements(...lit, this.lit);
    Cartesian3.fromElements(...shade, this.shade);
    const threshold = w.coverage === 0 ? 1 : 0.66 - 0.42 * w.coverage;
    Cartesian4.fromElements(w.base, w.top, threshold, 0.014, this.cloud);
    // The globe's own sky already contains some haze, so clear weather adds only a part,
    // more at dusk to cover the green tint of the globe's horizon.
    // Under a closed deck no sky is left, so the horizon is all haze.
    const onSky = Math.max(0.4 + 0.45 * warm, 0.2 + 0.8 * smoothstep(30000, 8000, w.visibility), smoothstep(0.7, 1, w.coverage));
    Cartesian4.fromElements(alt, 3.912 / w.visibility + CLEAN_AIR, w.hazeHeight, onSky, this.air);
  }
}
