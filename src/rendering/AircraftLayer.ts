import {
  ACESFilmicToneMapping, BackSide, Color, DirectionalLight, FogExp2, Mesh, PCFShadowMap, PMREMGenerator, PerspectiveCamera,
  PlaneGeometry, PointLight, Scene, SRGBColorSpace, ShaderChunk, ShaderMaterial, ShadowMaterial, SphereGeometry, Vector3, WebGLRenderer,
} from 'three';
import type { WebGLRenderTarget } from 'three';
import type { AircraftModel } from '../game/aircraft/models/types';
import type { Quat } from '../game/physics/math';
import { clamp, smoothstep } from '../game/physics/math';
import type { Enu } from '../geospatial/cesium/World';
import { Rain } from './Rain';

// Three.js takes five samples around each point, too few for a wide soft edge without visible grain.
const FIVE_TAPS = /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( 0[\s\S]*?\) \* 0\.2;/;
const SHADOWS = ShaderChunk.shadowmap_pars_fragment.replace(FIVE_TAPS, `shadow = 0.0;
for ( int i = 0; i < SHADOW_TAPS; i ++ ) shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, SHADOW_TAPS, phi ) * radius, shadowCoord.z ) );
shadow /= float( SHADOW_TAPS );`);
ShaderChunk.shadowmap_pars_fragment = `#define SHADOW_TAPS 10\n${SHADOWS}`;

/**
 * Transparent Three.js canvas above the globe. It holds the aircraft and its shadow.
 * The aircraft is always the origin: x east, y up, z south, in metres. That keeps
 * coordinates small, so there is no floating-point jitter anywhere on Earth.
 */
export class AircraftLayer {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(50, 1, 0.3, 4000);
  private readonly scene = new Scene();
  private readonly fog = new FogExp2(0xffffff, 0);
  readonly rain = new Rain();
  private readonly sunLight = new DirectionalLight('#ffffff', 3);
  /** Dim cabin light at night. Always in the scene, so switching views does not recompile shaders. */
  private readonly cabinLight = new PointLight('#ffc98f', 0, 3, 2);
  private readonly shadowPlane: Mesh<PlaneGeometry, ShadowMaterial>;
  /** Softness of the shadow on the ground, in shadow map pixels. */
  private readonly groundBlur = { value: 2 };
  private readonly pmrem: PMREMGenerator;
  private readonly skyScene = new Scene();
  private readonly skyMaterial: ShaderMaterial;
  private environment: WebGLRenderTarget | null = null;
  private environmentSun = new Vector3(9, 9, 9);
  private environmentDirect = 1;
  private model: AircraftModel | null = null;
  private size = 20;
  private scale = 1;
  private inside = false;
  private fence: WebGLSync | null = null;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.shadowMap.type = PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.sunLight.castShadow = true;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight, this.sunLight.target, this.cabinLight, this.rain.object);
    this.scene.fog = this.fog;

    this.shadowPlane = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial({ color: '#0a1420', opacity: 0.5, depthWrite: false }));
    this.shadowPlane.material.onBeforeCompile = (shader) => {
      shader.uniforms.groundBlur = this.groundBlur;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <shadowmap_pars_fragment>',
        `#define SHADOW_TAPS 28\nuniform float groundBlur;\n${SHADOWS.replaceAll('shadowRadius * texelSize', 'groundBlur * texelSize')}`,
      );
    };
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.shadowPlane.receiveShadow = true;
    this.scene.add(this.shadowPlane);

    // A simple sky used only for reflections and ambient light on the aircraft.
    this.pmrem = new PMREMGenerator(this.renderer);
    this.skyMaterial = new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      uniforms: {
        zenith: { value: new Color() }, horizon: { value: new Color() }, ground: { value: new Color() },
        glow: { value: new Color() }, sun: { value: new Vector3(0, 1, 0) },
      },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        varying vec3 d;
        uniform vec3 zenith, horizon, ground, glow, sun;
        void main() {
          vec3 n = normalize(d);
          vec3 c = mix(horizon, zenith, pow(clamp(n.y, 0.0, 1.0), 0.45));
          c = mix(c, ground, smoothstep(0.0, -0.12, n.y));
          c += glow * pow(max(dot(n, sun), 0.0), 24.0);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.skyScene.add(new Mesh(new SphereGeometry(10, 48, 32), this.skyMaterial));
  }

  setModel(model: AircraftModel, wingspan: number) {
    if (this.model) this.disposeModel(this.model);
    this.model = model;
    this.size = wingspan;
    this.scene.add(model.root);
    this.setInside(false);
  }

  /** Cockpit view: closer near plane, sharper shadows around the pilot, less sky light in the cabin. */
  setInside(inside: boolean) {
    this.inside = inside;
    this.camera.near = inside ? 0.03 : 0.3;
    this.scene.environmentIntensity = inside ? 0.85 : 1;
    for (const o of this.model?.exterior ?? []) o.visible = !inside;
    const s = this.sunLight.shadow.camera;
    const r = inside ? 2 : this.size * 0.75;
    s.left = s.bottom = -r;
    s.right = s.top = r;
  }

  private disposeModel(model: AircraftModel) {
    this.scene.remove(model.root);
    model.root.traverse((o) => {
      const mesh = o as Mesh;
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of materials) {
        for (const value of Object.values(m)) {
          if (value && typeof value === 'object' && 'isTexture' in value) (value as { dispose(): void }).dispose();
        }
        m.dispose();
      }
    });
  }

  setShadowMap(wanted: number) {
    const size = Math.min(wanted, this.renderer.capabilities.maxTextureSize);
    this.sunLight.shadow.radius = Math.max(1.5, size / 1100);
    this.renderer.shadowMap.enabled = size > 0;
    this.shadowPlane.visible = size > 0;
    this.sunLight.shadow.mapSize.set(size || 512, size || 512);
    this.sunLight.shadow.map?.dispose();
    this.sunLight.shadow.map = null;
  }

  setResolution(scale: number) {
    this.scale = scale;
  }

  /** Haze between the camera and the aircraft: display colour and extinction (1/m). */
  setHaze(colour: [number, number, number], density: number) {
    this.fog.color.setRGB(...colour, SRGBColorSpace);
    this.fog.density = density;
  }

  /**
   * `sun` is east/north/up; `agl` is the height of the aircraft origin above ground (m).
   * `direct` is the share of sunlight that gets through cloud and fog.
   */
  setSun(sun: Enu, agl: number, direct = 1) {
    const dir = new Vector3(sun[0], sun[2], -sun[1]);
    const day = smoothstep(-0.1, 0.18, dir.y);
    const warm = 1 - smoothstep(0.02, 0.4, dir.y);
    // The sun itself is hidden once it sets; a faint overhead light stands in for the moon.
    const lit = dir.clone();
    if (lit.y < 0.03) lit.y = 0.03;
    lit.normalize();
    this.sunLight.color.setRGB(1, 1 - 0.42 * warm, 1 - 0.72 * warm);
    this.sunLight.intensity = 0.22 + 3.2 * smoothstep(-0.04, 0.22, dir.y) * (0.04 + 0.96 * direct);

    this.cabinLight.intensity = this.inside ? 0.45 * (1 - day) : 0;
    this.cabinLight.position.copy(this.camera.position).addScaledVector(this.camera.up, 0.3);

    const drop = clamp(agl / lit.y, 0, 2500);
    this.sunLight.target.position.set(0, 0, 0);
    if (this.inside) this.sunLight.target.position.copy(this.camera.position);
    this.sunLight.position.copy(lit).multiplyScalar(this.size * 1.5).add(this.sunLight.target.position);
    this.sunLight.shadow.camera.near = 0.5;
    this.sunLight.shadow.camera.far = this.size * 3 + (this.inside ? 0 : drop);
    this.sunLight.shadow.camera.updateProjectionMatrix();

    // The sun is a disc, so an edge blurs with its distance from the ground.
    const blur = clamp(0.035 + 0.018 * (agl / lit.y), 0.05, this.size * 0.1);
    this.groundBlur.value = (blur * this.sunLight.shadow.mapSize.x) / (this.size * 1.5);

    this.shadowPlane.position.copy(lit).multiplyScalar(-agl / lit.y);
    this.shadowPlane.position.y += 0.04;
    this.shadowPlane.scale.setScalar(this.size * 6);
    // Fades with height, as haze and distance soften real shadows.
    this.shadowPlane.material.opacity = 0.5 * direct * smoothstep(0.02, 0.2, dir.y) * (1 - smoothstep(150, 900, agl));
    this.shadowPlane.visible = !this.inside && this.renderer.shadowMap.enabled && this.shadowPlane.material.opacity > 0.01;

    if (dir.distanceTo(this.environmentSun) < 0.02 && Math.abs(direct - this.environmentDirect) < 0.08) return;
    this.environmentDirect = direct;
    this.environmentSun.copy(dir);
    const u = this.skyMaterial.uniforms;
    const mix = (name: string, dayColour: string, nightColour: string, gain: number) =>
      (u[name].value as Color).set(nightColour).lerp(new Color(dayColour), day).multiplyScalar(0.55 + (gain - 0.55) * day);
    mix('zenith', '#3f7fd0', '#0b1430', 0.95);
    mix('horizon', '#cfe2f2', '#141d38', 1.15);
    mix('ground', '#5d6a55', '#05070a', 0.55);
    (u.horizon.value as Color).lerp(new Color('#ff9a55'), warm * day * 0.7);
    // Below cloud the light is grey and comes from everywhere.
    const cloudLight = new Color('#a9b1b8').multiplyScalar(0.03 + 0.82 * day);
    (u.zenith.value as Color).lerp(cloudLight, 1 - direct);
    (u.horizon.value as Color).lerp(cloudLight, 1 - direct);
    (u.glow.value as Color).set('#ffd9a0').multiplyScalar(2.2 * day * direct);
    (u.sun.value as Vector3).copy(dir);
    const next = this.pmrem.fromScene(this.skyScene, 0.01);
    this.scene.environment = next.texture;
    this.environment?.dispose();
    this.environment = next;
  }

  /** Body-to-NED attitude, converted to this layer's axes. */
  setAttitude([w, x, y, z]: Quat) {
    this.model?.root.quaternion.set(y, -z, -x, w);
  }

  resize() {
    const w = this.container.clientWidth, h = Math.max(1, this.container.clientHeight);
    if (this.renderer.getPixelRatio() !== this.scale) this.renderer.setPixelRatio(this.scale);
    const canvas = this.renderer.domElement;
    if (canvas.style.width !== `${w}px` || canvas.style.height !== `${h}px`) this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.fence) gl.deleteSync(this.fence);
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }

  /**
   * True while the GPU is still drawing the previous frame. Starting another one then only
   * builds a queue, and the next texture upload has to wait for all of it, which shows as stutter.
   */
  get busy(): boolean {
    if (!this.fence) return false;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    return !gl.isContextLost() && gl.getSyncParameter(this.fence, gl.SYNC_STATUS) !== gl.SIGNALED;
  }

  destroy() {
    if (this.model) this.disposeModel(this.model);
    this.rain.dispose();
    this.environment?.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
