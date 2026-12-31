import { BufferAttribute, BufferGeometry, Color, LineSegments, ShaderMaterial, Vector3 } from 'three';
import type { Camera } from 'three';

const DROPS = 7000;
/** Edge of the cube of rain around the camera (m). */
const BOX = 34;
/** Fall speed of a medium raindrop (m/s). */
const FALL = 7.5;

/** Rain streaks around the camera. Their slant comes from the wind and the aircraft's own speed. */
export class Rain {
  readonly object: LineSegments<BufferGeometry, ShaderMaterial>;
  private readonly shift = new Vector3();
  private readonly velocity = new Vector3();

  constructor() {
    const seeds = new Float32Array(DROPS * 6);
    const ends = new Float32Array(DROPS * 2);
    for (let i = 0; i < DROPS; i++) {
      const p = [Math.random(), Math.random(), Math.random()];
      seeds.set([...p, ...p], i * 6);
      ends[i * 2 + 1] = 1;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(seeds, 3));
    g.setAttribute('end', new BufferAttribute(ends, 1));
    this.object = new LineSegments(g, new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        shift: { value: this.shift }, velocity: { value: this.velocity }, colour: { value: new Color() }, amount: { value: 0 },
      },
      vertexShader: `
        attribute float end;
        uniform vec3 shift, velocity;
        varying float fade;
        void main() {
          vec3 p = mod(position * ${BOX.toFixed(1)} + shift - cameraPosition, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)};
          float r = length(p);
          // Nothing within arm's reach: that space is inside the cockpit.
          fade = smoothstep(2.4, 4.0, r) * (1.0 - smoothstep(${(BOX * 0.3).toFixed(1)}, ${(BOX * 0.5).toFixed(1)}, r)) * (1.0 - 0.7 * end);
          gl_Position = projectionMatrix * viewMatrix * vec4(p + cameraPosition - velocity * 0.016 * end, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 colour;
        uniform float amount;
        varying float fade;
        void main() { gl_FragColor = vec4(colour, fade * amount); }`,
    }));
    this.object.frustumCulled = false;
    this.object.renderOrder = 5;
    this.object.visible = false;
  }

  /** `air` is the air's velocity relative to the aircraft: east, up, south (m/s). */
  update(amount: number, air: [number, number, number], colour: [number, number, number], camera: Camera, dt: number) {
    this.object.visible = amount > 0.01;
    if (!this.object.visible) return;
    this.velocity.set(air[0], air[1] - FALL, air[2]);
    this.shift.addScaledVector(this.velocity, dt);
    // Keep the numbers small on long flights.
    for (const k of ['x', 'y', 'z'] as const) this.shift[k] %= BOX;
    const u = this.object.material.uniforms;
    u.amount.value = 0.62 * amount;
    (u.colour.value as Color).setRGB(...colour).multiplyScalar(1.12);
    camera.updateMatrixWorld();
  }

  dispose() {
    this.object.geometry.dispose();
    this.object.material.dispose();
  }
}
