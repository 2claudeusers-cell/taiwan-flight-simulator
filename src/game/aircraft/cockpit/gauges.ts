/** Parts for round analogue instruments: painted faces and real 3D needles. */
import {
  BufferGeometry, CanvasTexture, CircleGeometry, CylinderGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial,
  RingGeometry, SRGBColorSpace,
} from 'three';
import type { Object3D } from 'three';
import { matte } from '../../../rendering/materials';
import { DEG } from '../../physics/math';
import { needleAngle } from './gaugeMath';
import type { Scale } from './gaugeMath';

/** Face resolution (px); painted once, so detail costs only a little memory. */
const SIZE = 640;
const FONT = 'Bahnschrift, Arial, sans-serif';
export const INK = '#f2f2ea';

/** Materials that glow at night, like real instrument lighting. */
export class PanelLights {
  private readonly materials: MeshStandardMaterial[] = [];
  private level = -1;

  /** A face lit by the sun by day and by its own lamp at night. */
  face(texture: CanvasTexture): MeshStandardMaterial {
    const m = new MeshStandardMaterial({
      map: texture, emissiveMap: texture, emissive: '#ffffff', emissiveIntensity: 0.25, roughness: 0.6,
    });
    this.materials.push(m);
    return m;
  }

  ink(color: string): MeshStandardMaterial {
    const m = new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.25, roughness: 0.5 });
    this.materials.push(m);
    return m;
  }

  set(night: number) {
    const level = 0.25 + 0.45 * night;
    if (Math.abs(level - this.level) < 0.01) return;
    this.level = level;
    for (const m of this.materials) m.emissiveIntensity = level;
  }
}

/** Canvas with the origin at the centre and a radius of 1, y down. */
export function paintFace(draw: (ctx: CanvasRenderingContext2D) => void, size = SIZE): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0c0d0f';
  ctx.fillRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2);
  ctx.scale(size / 2, size / 2);
  draw(ctx);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

export function faceText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, colour = INK) {
  ctx.save();
  ctx.translate(x, y);
  // Fonts below one unit do not render reliably, so draw large and scale down.
  ctx.scale(size / 100, size / 100);
  ctx.font = `600 100px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = colour;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

export interface DialSpec {
  scale: Scale;
  minor: number;
  major: number;
  label: (v: number) => string;
  title: string;
  unit?: string;
  /** Coloured operating ranges: from, to, colour, radius. */
  arcs?: [number, number, string, number?][];
  redline?: number;
}

const onDial = (deg: number, r: number): [number, number] => [Math.sin(deg * DEG) * r, -Math.cos(deg * DEG) * r];

export function dialFace(d: DialSpec): CanvasTexture {
  return paintFace((ctx) => {
    for (const [a, b, colour, r = 0.93] of d.arcs ?? []) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 0.07;
      ctx.beginPath();
      ctx.arc(0, 0, r, (needleAngle(d.scale, a) - 90) * DEG, (needleAngle(d.scale, b) - 90) * DEG);
      ctx.stroke();
    }
    ctx.strokeStyle = INK;
    const steps = Math.round((d.scale.max - d.scale.min) / d.minor);
    const every = Math.round(d.major / d.minor);
    for (let i = 0; i <= steps; i++) {
      const v = d.scale.min + i * d.minor;
      const a = needleAngle(d.scale, v);
      const major = i % every === 0;
      ctx.lineWidth = major ? 0.03 : 0.015;
      ctx.beginPath();
      ctx.moveTo(...onDial(a, 0.93));
      ctx.lineTo(...onDial(a, major ? 0.77 : 0.84));
      ctx.stroke();
      if (major) faceText(ctx, d.label(v), ...onDial(a, 0.6), 0.2);
    }
    if (d.redline !== undefined) {
      ctx.strokeStyle = '#e8352b';
      ctx.lineWidth = 0.045;
      ctx.beginPath();
      ctx.moveTo(...onDial(needleAngle(d.scale, d.redline), 0.97));
      ctx.lineTo(...onDial(needleAngle(d.scale, d.redline), 0.72));
      ctx.stroke();
    }
    faceText(ctx, d.title, 0, -0.27, 0.13);
    if (d.unit) faceText(ctx, d.unit, 0, 0.32, 0.12);
  });
}

/** Housing with a bezel. The face lies in the xy plane, looking aft (+z). */
export function gaugeBody(radius: number, face: MeshStandardMaterial): Group {
  const g = new Group();
  const dial = new Mesh(new CircleGeometry(radius, 48), face);
  dial.receiveShadow = true;
  const ring = new Mesh(new RingGeometry(radius * 0.97, radius * 1.12, 48), matte('#2a2c2f', 0.45));
  ring.position.z = 0.006;
  const wall = new Mesh(new CylinderGeometry(radius * 1.12, radius * 1.12, 0.006, 48, 1, true), matte('#1a1b1d'));
  wall.rotation.x = Math.PI / 2;
  wall.position.z = 0.003;
  g.add(dial, ring, wall);
  return g;
}

/** Tapered pointer along +y with a short counterweight, turning about z. */
export function needle(length: number, width: number, material: MeshStandardMaterial, z = 0.003): Mesh {
  const g = new BufferGeometry();
  const w = width / 2, t = length * 0.22;
  g.setAttribute('position', new Float32BufferAttribute([
    -w * 0.7, -t, 0, w * 0.7, -t, 0, w, length * 0.8, 0, -w, length * 0.8, 0, 0, length, 0,
  ], 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 3, 2, 4]);
  g.computeVertexNormals();
  const m = new Mesh(g, material);
  m.position.z = z;
  return m;
}

export function hub(radius: number, z = 0.0045): Mesh {
  const m = new Mesh(new CircleGeometry(radius, 20), matte('#33363a', 0.4));
  m.position.z = z;
  return m;
}

/** Turns a part clockwise by an angle in degrees, as the pilot sees it. */
export const point = (o: Object3D, deg: number) => {
  o.rotation.z = -deg * DEG;
};
