import {
  BoxGeometry, CanvasTexture, CylinderGeometry, Group, InstancedMesh, LatheGeometry, Matrix4, Mesh,
  MeshStandardMaterial, SRGBColorSpace, SphereGeometry, TorusGeometry, Vector2,
} from 'three';
import type { Material } from 'three';
import { bladeGeometry, controlSurface, deflect, loftFuselage, solid, twoSided, wingPanel } from '../../../rendering/geometry';
import type { Hinged, Station, WingSection } from '../../../rendering/geometry';
import { SkinPainter, lamp, matte, metal, paint } from '../../../rendering/materials';
import { DEG, approach } from '../../physics/math';
import { createStraitCockpit } from '../cockpit/straitCockpit';
import { animateLamps } from './types';
import type { AircraftModel, Lamps } from './types';

const R = 1.97;
const FUSELAGE: Station[] = [
  { z: -17.5, y: -0.56, w: 0.03, top: 0.03, bottom: 0.03 },
  { z: -17.35, y: -0.55, w: 0.36, top: 0.32, bottom: 0.33 },
  { z: -17.0, y: -0.51, w: 0.72, top: 0.64, bottom: 0.65 },
  { z: -16.3, y: -0.4, w: 1.13, top: 1.05, bottom: 1.02 },
  { z: -15.4, y: -0.24, w: 1.49, top: 1.52, bottom: 1.36 },
  { z: -14.4, y: -0.08, w: 1.77, top: 1.86, bottom: 1.7 },
  { z: -13.2, y: 0, w: 1.93, top: 1.96, bottom: 1.92 },
  { z: -12, y: 0, w: R, top: R, bottom: R },
  { z: 8.5, y: 0, w: R, top: R, bottom: R },
  { z: 11.5, y: 0.1, w: 1.83, top: 1.86, bottom: 1.62 },
  { z: 15, y: 0.55, w: 1.28, top: 1.36, bottom: 1.05 },
  { z: 18, y: 1.0, w: 0.68, top: 0.78, bottom: 0.62 },
  { z: 20, y: 1.32, w: 0.24, top: 0.28, bottom: 0.26 },
];

const WING: WingSection[] = [
  { span: 0, y: -1.3, z: -4.7, chord: 8.2, t: 0.14 },
  { span: 1.9, y: -1.2, z: -3.6, chord: 7.0, t: 0.14 },
  { span: 6, y: -0.92, z: -1.4, chord: 4.5, t: 0.12 },
  { span: 16.3, y: 0.0, z: 4.0, chord: 1.6, t: 0.1 },
];
/** Blended winglet, continuing from the wing tip. */
const WINGLET: WingSection[] = [
  { span: 16.3, y: 0.0, z: 4.0, chord: 1.6, t: 0.1 },
  { span: 16.62, y: 0.12, z: 4.25, chord: 1.45, t: 0.09 },
  { span: 16.85, y: 0.5, z: 4.6, chord: 1.2, t: 0.08 },
  { span: 17.0, y: 1.2, z: 5.2, chord: 0.9, t: 0.08 },
  { span: 17.15, y: 2.3, z: 6.1, chord: 0.5, t: 0.07 },
];
const TAIL: WingSection[] = [
  { span: 0, y: 1.0, z: 14.3, chord: 3.9, t: 0.1 },
  { span: 6.4, y: 1.55, z: 17.9, chord: 1.3, t: 0.09 },
];
const FIN: WingSection[] = [
  { span: 1.3, y: 0, z: 10.6, chord: 7.0, t: 0.09 },
  { span: 2.6, y: 0, z: 13.1, chord: 5.2, t: 0.1 },
  { span: 8.3, y: 0, z: 17.6, chord: 2.1, t: 0.09 },
];

const TEAL = '#0b6b75';
const DEEP = '#0a3a4c';
const GOLD = '#e6b04a';

/** Windows, doors, cockpit glazing and stripes. Returns colour and roughness maps. */
function livery() {
  const colour = new SkinPainter(FUSELAGE[0].z, FUSELAGE.at(-1)!.z, R);
  const rough = new SkinPainter(FUSELAGE[0].z, FUSELAGE.at(-1)!.z, R, 2048, 1024);
  colour.fill('#f5f6f6');
  rough.fill('rgb(0,95,0)');

  const windowRow = (draw: (z: number) => void) => {
    for (let z = -12.6; z < 11; z += 0.53) {
      // Gaps at the overwing exits.
      if (Math.abs(z + 1.2) < 0.2 || Math.abs(z - 0.4) < 0.2) continue;
      draw(z);
    }
  };
  const rounded = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, r);
  };
  const windshield = (ctx: CanvasRenderingContext2D) => {
    // Three panes per side, following the nose contour.
    const panes: [number, number][][] = [
      [[-16.02, 2.98], [-15.42, 2.98], [-15.02, 1.78], [-15.86, 1.5]],
      [[-15.79, 1.42], [-14.96, 1.7], [-14.62, 0.92], [-15.5, 0.66]],
      [[-14.88, 1.62], [-14.3, 1.5], [-14.0, 0.98], [-14.52, 0.9]],
    ];
    for (const p of panes) {
      ctx.beginPath();
      p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  };

  colour.sides((ctx, side) => {
    ctx.fillStyle = '#dfe3e5';
    ctx.fillRect(-18, -3.2, 40, 1.55);
    // Tail sweep.
    const sweep = (style: string, offset: number) => {
      ctx.fillStyle = style;
      ctx.beginPath();
      ctx.moveTo(6.2 + offset, -3.2);
      ctx.bezierCurveTo(8.5 + offset, -1.5, 10 + offset, 1, 11.2 + offset, 3.2);
      ctx.lineTo(21, 3.2);
      ctx.lineTo(21, -3.2);
      ctx.fill();
    };
    sweep(GOLD, 0);
    sweep(TEAL, 0.35);
    sweep(DEEP, 3.4);

    ctx.lineJoin = 'round';
    windowRow((z) => {
      ctx.fillStyle = '#c9ced1';
      rounded(ctx, z, 0.55, 0.32, 0.45, 0.14);
      ctx.fill();
      ctx.fillStyle = '#1a2229';
      rounded(ctx, z, 0.55, 0.23, 0.35, 0.1);
      ctx.fill();
    });
    ctx.strokeStyle = 'rgba(70,80,88,0.75)';
    ctx.lineWidth = 0.035;
    for (const z of [-13.45, 11.75]) {
      rounded(ctx, z, 0.1, 0.86, 1.85, 0.14);
      ctx.stroke();
    }
    for (const z of [-1.2, 0.4]) {
      rounded(ctx, z, 0.4, 0.55, 1.0, 0.12);
      ctx.stroke();
      ctx.fillStyle = '#1a2229';
      rounded(ctx, z, 0.55, 0.23, 0.35, 0.1);
      ctx.fill();
    }
    if (side === 'right') {
      for (const z of [-8, 5.6]) ctx.strokeRect(z - 0.65, -1.75, 1.3, 1);
    }
    ctx.strokeStyle = 'rgba(90,100,108,0.22)';
    ctx.lineWidth = 0.014;
    ctx.beginPath();
    for (let z = -11; z < 18; z += 2.6) {
      ctx.moveTo(z, -3);
      ctx.lineTo(z, 3);
    }
    ctx.stroke();

    ctx.fillStyle = '#10161b';
    ctx.strokeStyle = '#8c959b';
    ctx.lineWidth = 0.05;
    windshield(ctx);
    ctx.fillStyle = DEEP;
    SkinPainter.text(ctx, side, 'TAIWAN FLIGHT SIM', -6.9, 1.52, 0.72, 'italic 800 100px Arial');
    ctx.fillStyle = '#f5f6f6';
    SkinPainter.text(ctx, side, 'TW-200S', 12.9, -0.25, 0.42);
  });
  rough.sides((ctx) => {
    ctx.fillStyle = ctx.strokeStyle = 'rgb(0,12,0)';
    ctx.lineWidth = 0.01;
    windowRow((z) => {
      rounded(ctx, z, 0.55, 0.23, 0.35, 0.1);
      ctx.fill();
    });
    windshield(ctx);
  });
  return { map: colour.texture(), roughnessMap: rough.texture(false) };
}

function spiral(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2b2f33';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#f2f2f2';
  ctx.lineWidth = 9;
  ctx.beginPath();
  // In sphere UV space a diagonal line becomes a spiral.
  ctx.moveTo(20, 128);
  ctx.quadraticCurveTo(50, 80, 90, 60);
  ctx.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export function createStrait200(): AircraftModel {
  const root = new Group();
  const white = twoSided(paint('#f5f6f6'));
  const grey = twoSided(paint('#c3c9cd', { roughness: 0.45, clearcoat: 0.4 }));
  const teal = twoSided(paint(TEAL));
  const deep = twoSided(paint(DEEP));
  const steel = twoSided(metal('#c8cdd1', 0.18));
  const hot = twoSided(metal('#77706a', 0.42));
  const dark = twoSided(matte('#16191c'));
  const rubber = matte('#131313', 0.95);

  const body = solid(loftFuselage(FUSELAGE, { around: 72, along: 110 }).skin, paint('#ffffff', { ...livery(), roughness: 1 }));
  root.add(body);

  // Wing-body fairing.
  const fairing = solid(new SphereGeometry(1, 40, 24), grey);
  fairing.scale.set(2.02, 0.95, 5.6);
  fairing.position.set(0, -1.42, 0.2);
  root.add(fairing);

  const flaps: Hinged[] = [];
  const ailerons: Hinged[] = [];
  const elevators: Hinged[] = [];
  const spoilers: { mesh: Group; side: number }[] = [];

  const engines: Group[] = [];
  for (const kind of ['right', 'left'] as const) {
    const sign = kind === 'right' ? 1 : -1;
    root.add(solid(wingPanel(kind, WING, 0, 16.3, 0, 0.74), grey));
    // Polished leading edge.
    root.add(solid(wingPanel(kind, WING.map((s) => ({ ...s, z: s.z - 0.012, t: s.t * 1.012 })), 2, 16.3, 0, 0.045), steel));
    for (const [a, b] of [[0, 2.15], [5.75, 6.15], [11.7, 12.0], [15.6, 16.3]]) {
      root.add(solid(wingPanel(kind, WING, a, b, 0.74, 1), grey));
    }
    root.add(solid(wingPanel(kind, WINGLET, 16.3, 17.15, 0, 1), teal));
    for (const [a, b] of [[2.17, 5.73], [6.17, 11.68]]) {
      const f = controlSurface(kind, WING, a, b, 0.745, grey);
      flaps.push(f);
      root.add(f.group);
      // Flap track fairings.
      for (const at of [a + (b - a) * 0.3, a + (b - a) * 0.8]) {
        const pod = solid(new SphereGeometry(1, 16, 10), grey);
        const f01 = (at - 1.9) / 14.4;
        pod.scale.set(0.13, 0.17, 1.15);
        pod.position.set(sign * at, -1.38 + at * 0.082, at < 6 ? 2.6 : 2.0 + (at - 6) * 0.29 + f01 * 0.3);
        root.add(pod);
      }
    }
    const aileron = controlSurface(kind, WING, 12.02, 15.58, 0.745, grey);
    ailerons.push(aileron);
    root.add(aileron.group);

    // Spoiler panels hinged at their front edge on the upper surface.
    for (const at of [7.2, 8.6, 10]) {
      const hinge = new Group();
      const f = (at - 6) / 10.3;
      const chord = 4.5 + (1.6 - 4.5) * f;
      hinge.position.set(sign * at, -0.92 + 0.92 * f + chord * 0.075, -1.4 + 5.4 * f + chord * 0.55);
      hinge.rotation.y = -sign * 0.3;
      const panel = solid(new BoxGeometry(1.3, 0.03, chord * 0.17), white);
      panel.position.z = chord * 0.085;
      hinge.add(panel);
      const lift = new Group();
      lift.add(hinge);
      root.add(lift);
      spoilers.push({ mesh: hinge, side: sign });
    }

    root.add(solid(wingPanel(kind, TAIL, 0, 6.4, 0, 0.7, 0), white));
    const elevator = controlSurface(kind, TAIL, 1.0, 6.3, 0.705, white, 0);
    elevators.push(elevator);
    root.add(elevator.group);

    // Engine nacelle.
    const nacelle = new Group();
    nacelle.position.set(sign * 5.8, -2.22, -5.1);
    const lathe = (points: [number, number][], m: Material) => {
      const mesh = solid(new LatheGeometry(points.map(([z, r]) => new Vector2(r, z)), 56), m);
      // Lathe spins about y; turn it so that profile height runs aft.
      mesh.rotation.x = Math.PI / 2;
      nacelle.add(mesh);
    };
    lathe([[0.02, 0.9], [0.0, 0.95], [0.04, 1.0], [0.16, 1.06], [0.3, 1.09]], steel);
    lathe([[0.3, 1.09], [0.8, 1.14], [1.6, 1.13], [2.5, 1.03], [3.15, 0.9], [3.16, 0.86], [2.6, 0.9]], teal);
    lathe([[0.02, 0.9], [0.25, 0.86], [0.75, 0.88]], grey);
    lathe([[2.4, 0.66], [3.2, 0.62], [3.8, 0.48], [4.15, 0.38], [4.15, 0.35], [3.7, 0.38]], hot);
    lathe([[3.6, 0.3], [4.2, 0.2], [4.7, 0.02]], hot);
    lathe([[0.95, 0.02], [0.95, 0.88]], dark);
    lathe([[2.62, 0.64], [2.62, 0.92]], dark);
    const fan = new Group();
    fan.position.z = 0.75;
    const blades = new InstancedMesh(
      bladeGeometry(0.24, 0.87, (f) => 0.13 + 0.13 * f, (f) => (28 + 34 * f) * DEG, 0.05),
      twoSided(metal('#6d747a', 0.3)), 24,
    );
    const m = new Matrix4();
    for (let i = 0; i < 24; i++) blades.setMatrixAt(i, m.makeRotationZ((i / 24) * 2 * Math.PI));
    const cone = solid(new SphereGeometry(0.27, 28, 18), new MeshStandardMaterial({ map: spiral(), roughness: 0.5 }));
    cone.scale.set(1, 1.5, 1);
    cone.rotation.x = -Math.PI / 2;
    fan.add(blades, cone);
    nacelle.add(fan);
    engines.push(fan);
    root.add(nacelle);
    // Pylon.
    const pylon = solid(wingPanel('fin', [
      { span: -1.35, y: sign * 5.8, z: -4.1, chord: 4.6, t: 0.08 },
      { span: -0.85, y: sign * 5.8, z: -2.2, chord: 3.2, t: 0.1 },
    ], -1.35, -0.85, 0, 1, 0), white);
    root.add(pylon);
  }

  root.add(solid(wingPanel('fin', FIN, 1.3, 8.3, 0, 0.7, 0), deep));
  const rudder = controlSurface('fin', FIN, 2.3, 8.2, 0.705, teal, 0);
  root.add(rudder.group);

  // Landing gear.
  const wheelPair = (r: number, w: number, gap: number) => {
    const g = new Group();
    for (const x of [-gap, gap]) {
      const tyre = solid(new TorusGeometry(r * 0.7, r * 0.3, 16, 32), rubber);
      tyre.rotation.y = Math.PI / 2;
      tyre.scale.z = w / (r * 0.6);
      tyre.position.x = x;
      const hub = solid(new CylinderGeometry(r * 0.5, r * 0.5, w * 0.9, 24), steel);
      hub.rotation.z = Math.PI / 2;
      hub.position.x = x;
      g.add(tyre, hub);
    }
    const axle = solid(new CylinderGeometry(0.06, 0.06, gap * 2, 12), steel);
    axle.rotation.z = Math.PI / 2;
    g.add(axle);
    return g;
  };
  const leg = (x: number, y: number, z: number, r: number, w: number, gap: number, thick: number) => {
    const pivot = new Group();
    pivot.position.set(x, y, z);
    const strut = new Group();
    const length = 4.0 + y - r;
    const outer = solid(new CylinderGeometry(thick, thick, length * 0.62, 18), white);
    outer.position.y = -length * 0.31;
    const inner = solid(new CylinderGeometry(thick * 0.62, thick * 0.62, length * 0.5, 18), steel);
    inner.position.y = -length * 0.75;
    const wheels = wheelPair(r, w, gap);
    wheels.position.y = -length;
    const brace = solid(new CylinderGeometry(thick * 0.4, thick * 0.4, length * 0.75, 10), steel);
    brace.position.set(0, -length * 0.33, -length * 0.2);
    brace.rotation.x = 0.55;
    strut.add(inner, wheels);
    pivot.add(outer, brace, strut);
    root.add(pivot);
    return { pivot, strut };
  };
  const nose = leg(0, -1.5, -12.5, 0.38, 0.2, 0.22, 0.09);
  const mains = [-3.6, 3.6].map((x) => leg(x, -1.15, 0.9, 0.56, 0.36, 0.42, 0.15));
  const gearDoor = [-1, 1].map((side) => {
    const door = new Mesh(new BoxGeometry(0.04, 0.55, 1.7), white);
    door.position.set(side * 0.45, -2.1, -12.6);
    root.add(door);
    return door;
  });

  const lamps: Lamps = {
    steady: [lamp('#ff2a20', 0.8, -16.6, 0.1, 4.2), lamp('#25ff5a', 0.8, 16.6, 0.1, 4.2), lamp('#ffffff', 0.6, 0, 1.35, 20.1)],
    strobes: [lamp('#ffffff', 2.4, -17, 0.6, 5.2), lamp('#ffffff', 2.4, 17, 0.6, 5.2)],
    beacons: [lamp('#ff3020', 1.4, 0, 2.05, 0), lamp('#ff3020', 1.4, 0, -2.45, 0)],
  };
  root.add(...lamps.steady, ...lamps.strobes, ...lamps.beacons);

  let spin = 0;
  let compression = 0;
  return {
    root,
    exterior: [body],
    createCockpit: () => createStraitCockpit(FUSELAGE),
    animate(data, s, dt, time) {
      spin += (0.6 + data.engine * 7) * 2 * Math.PI * dt;
      for (const fan of engines) fan.rotation.z = -spin;
      deflect(ailerons[0], -s.roll * 20 * DEG);
      deflect(ailerons[1], s.roll * 20 * DEG);
      for (const f of flaps) deflect(f, s.flaps * 34 * DEG);
      for (const e of elevators) deflect(e, -s.pitch * 22 * DEG);
      deflect(rudder, s.yaw * 22 * DEG);
      for (const { mesh, side } of spoilers) {
        // Spoilers also assist roll on the down-going wing.
        const roll = Math.max(0, side * s.roll - 0.3) * 0.5;
        mesh.rotation.x = -Math.min(1, s.spoilers + roll) * 48 * DEG;
      }

      const up = 1 - s.gear;
      nose.pivot.rotation.x = up * 100 * DEG;
      mains[0].pivot.rotation.z = up * 84 * DEG;
      mains[1].pivot.rotation.z = -up * 84 * DEG;
      const visible = s.gear > 0.02;
      for (const g of [nose, ...mains]) g.pivot.visible = visible;
      for (const d of gearDoor) d.visible = visible;
      compression = approach(compression, data.onGround ? 0.25 : 0, dt * 0.8);
      nose.strut.position.y = compression * 0.8;
      for (const g of mains) g.strut.position.y = compression;
      animateLamps(lamps, time);
    },
  };
}
