import {
  AdditiveBlending, CanvasTexture, Color, MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, Sprite, SpriteMaterial,
} from 'three';

export const paint = (color: string, extra: object = {}) =>
  new MeshPhysicalMaterial({ color, roughness: 0.38, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.12, ...extra });

export const metal = (color: string, roughness = 0.3) => new MeshStandardMaterial({ color, roughness, metalness: 0.95 });

export const matte = (color: string, roughness = 0.85) => new MeshStandardMaterial({ color, roughness, metalness: 0 });

export const glass = (opacity: number, tint = '#0d1a22') =>
  new MeshPhysicalMaterial({
    color: tint, roughness: 0.04, metalness: 0, transparent: true, opacity, clearcoat: 1, clearcoatRoughness: 0.02,
    depthWrite: false, envMapIntensity: 1.4,
  });

/** Metal skin for wings: seams, rivets and slight wear. `rib` is the distance between ribs (m). */
export function panels(color: string, rib: number, spars: number[], extra: object = {}) {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  // Two bays per tile, one a little duller than the other, with streaks along the airflow.
  ctx.fillStyle = 'rgba(70,80,90,0.05)';
  ctx.fillRect(0, 0, size / 2, size);
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = `rgba(60,64,70,${0.012 + 0.02 * ((i * 37) % 10) / 10})`;
    ctx.fillRect((i * 173) % size, (i * 97) % (size / 2), 3 + ((i * 7) % 9), size);
  }
  const seam = (x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = 'rgba(38,46,54,0.5)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillRect(x + (w < h ? w : 0), y + (w < h ? 0 : h), w, h);
  };
  const rivet = (x: number, y: number) => {
    ctx.fillStyle = 'rgba(40,48,56,0.32)';
    ctx.fillRect(x, y, 3, 3);
  };
  for (const x of [0, size / 2]) {
    seam(x, 0, 3, size);
    for (let y = 6; y < size; y += 20) {
      rivet(x + 14, y);
      rivet((x + size - 14) % size, y);
    }
  }
  for (const f of spars) {
    // Texture rows run from the trailing edge down to the leading edge.
    const y = (1 - f) * size;
    seam(0, y, size, 3);
    for (let x = 6; x < size; x += 20) rivet(x, y - 12);
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = RepeatWrapping;
  map.repeat.x = 1 / (2 * rib);
  map.anisotropy = 16;
  return paint(color, { map, ...extra });
}

/** Canvas painted in model units, for fuselage liveries. */
export class SkinPainter {
  readonly canvas = document.createElement('canvas');
  readonly ctx: CanvasRenderingContext2D;

  /** z0..z1 is the fuselage extent; the other axis covers the angle around it. */
  constructor(private readonly z0: number, private readonly z1: number, private readonly radius: number, width = 4096, height = 2048) {
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d')!;
  }

  fill(style: string) {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.fillStyle = style;
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * Draws on each side in metres. x is the model z coordinate, y is the distance
   * up around the skin from mid-height, so a circular fuselage has no distortion.
   */
  sides(draw: (ctx: CanvasRenderingContext2D, side: 'right' | 'left') => void) {
    const { ctx, canvas } = this;
    const sx = canvas.width / (this.z1 - this.z0);
    const sy = canvas.height / (2 * Math.PI * this.radius);
    for (const side of ['right', 'left'] as const) {
      // Right side is a quarter turn from the keel, left side three quarters.
      const centre = canvas.height * (side === 'right' ? 0.75 : 0.25);
      ctx.setTransform(sx, 0, 0, side === 'right' ? -sy : sy, -this.z0 * sx, centre);
      ctx.save();
      draw(ctx, side);
      ctx.restore();
    }
  }

  /** Text readable from outside. (x, y) is the centre, `size` the letter height in metres. */
  static text(ctx: CanvasRenderingContext2D, side: 'right' | 'left', text: string, x: number, y: number, size: number, font = 'bold 100px Arial') {
    ctx.save();
    ctx.translate(x, y);
    const s = size / 72;
    // Viewed from the right, the nose is on the right, so text runs forward.
    ctx.scale(side === 'right' ? -s : s, -s);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  texture(srgb = true): CanvasTexture {
    const t = new CanvasTexture(this.canvas);
    if (srgb) t.colorSpace = SRGBColorSpace;
    t.anisotropy = 16;
    return t;
  }

  /** A riveted seam: a fine line with rows of rivets beside it. `k` is the rivet spacing (m). */
  static seam(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, k: number) {
    ctx.save();
    ctx.strokeStyle = 'rgba(24,30,36,0.4)';
    ctx.lineWidth = k * 0.22;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(24,30,36,0.3)';
    ctx.lineWidth = k * 0.26;
    ctx.setLineDash([k * 0.26, k * 0.74]);
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    const nx = (-(y1 - y0) / l) * k * 0.7, ny = ((x1 - x0) / l) * k * 0.7;
    ctx.beginPath();
    ctx.moveTo(x0 + nx, y0 + ny);
    ctx.lineTo(x1 + nx, y1 + ny);
    ctx.stroke();
    ctx.restore();
  }
}

let glow: CanvasTexture | null = null;
function glowTexture() {
  if (!glow) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    glow = new CanvasTexture(c);
  }
  return glow;
}

/** Navigation or strobe light. */
export function lamp(color: string, size: number, x: number, y: number, z: number): Sprite {
  const s = new Sprite(new SpriteMaterial({
    map: glowTexture(), color: new Color(color), blending: AdditiveBlending, transparent: true, depthWrite: false, fog: false,
  }));
  s.scale.setScalar(size);
  s.position.set(x, y, z);
  return s;
}
