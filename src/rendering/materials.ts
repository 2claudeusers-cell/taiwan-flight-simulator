import {
  AdditiveBlending, CanvasTexture, Color, MeshPhysicalMaterial, MeshStandardMaterial, SRGBColorSpace, Sprite, SpriteMaterial,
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
    t.anisotropy = 8;
    return t;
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
