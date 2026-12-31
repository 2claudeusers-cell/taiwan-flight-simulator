import {
  BoxGeometry, CanvasTexture, CapsuleGeometry, CircleGeometry, CylinderGeometry, DoubleSide, Group, LatheGeometry, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, TorusGeometry, Vector2, Vector3,
} from 'three';
import type { Material } from 'three';
import { bladeGeometry, controlSurface, deflect, loftFuselage, solid, teardrop, twoSided, wingPanel } from '../../../rendering/geometry';
import type { LoftOptions, Station, WingSection } from '../../../rendering/geometry';
import { SkinPainter, glass, lamp, matte, metal, paint, panels } from '../../../rendering/materials';
import { DEG } from '../../physics/math';
import { createSwallowCockpit } from '../cockpit/swallowCockpit';
import { animateLamps } from './types';
import type { AircraftModel, Lamps } from './types';

const FUSELAGE: Station[] = [
  { z: -2.36, y: 0.02, w: 0.3, top: 0.22, bottom: 0.28, n: 2.2 },
  { z: -2.25, y: 0.01, w: 0.42, top: 0.3, bottom: 0.38, n: 2.4 },
  { z: -1.8, y: 0, w: 0.52, top: 0.37, bottom: 0.5, n: 2.6 },
  { z: -1.15, y: 0, w: 0.56, top: 0.43, bottom: 0.56, n: 2.8 },
  { z: -0.45, y: 0, w: 0.57, top: 0.94, bottom: 0.58, n: 3 },
  { z: 0.6, y: 0, w: 0.57, top: 0.97, bottom: 0.58, n: 3 },
  { z: 1.25, y: 0, w: 0.52, top: 0.93, bottom: 0.52, n: 2.9 },
  { z: 2.2, y: 0.05, w: 0.36, top: 0.45, bottom: 0.36, n: 2.4 },
  { z: 3.6, y: 0.1, w: 0.21, top: 0.27, bottom: 0.2, n: 2.2 },
  { z: 5.05, y: 0.16, w: 0.06, top: 0.14, bottom: 0.1, n: 2 },
];

/** Window openings, shared by the outer skin and the cabin lining. */
const WINDOWS: LoftOptions = {
  lines: [-1.1, -0.44, -0.38, 0.36, 0.46, 1.02, 1.3, 1.95],
  isGlass: (z, phi) => {
    const a = Math.abs(phi - Math.PI) / DEG;
    if (z > -1.1 && z < -0.44) return a < 61;
    if ((z > -0.38 && z < 0.36) || (z > 0.46 && z < 1.02)) return a > 39 && a < 67;
    return z > 1.3 && z < 1.95 && a < 44;
  },
};

const WING: WingSection[] = [
  { span: 0, y: 0.92, z: -0.55, chord: 1.63, t: 0.13 },
  { span: 2.7, y: 0.98, z: -0.55, chord: 1.63, t: 0.13 },
  { span: 5.3, y: 1.05, z: -0.36, chord: 1.15, t: 0.11 },
  { span: 5.5, y: 1.07, z: -0.2, chord: 0.8, t: 0.08 },
];
const TAIL: WingSection[] = [
  { span: 0, y: 0.16, z: 4.0, chord: 1.15, t: 0.09 },
  { span: 1.72, y: 0.16, z: 4.25, chord: 0.75, t: 0.08 },
];
const FIN: WingSection[] = [
  { span: 0.2, y: 0, z: 3.35, chord: 1.75, t: 0.08 },
  { span: 0.55, y: 0, z: 3.85, chord: 1.3, t: 0.09 },
  { span: 1.72, y: 0, z: 4.6, chord: 0.72, t: 0.08 },
];

const NAVY = '#12305c';
const CORAL = '#e4572e';

function livery() {
  const p = new SkinPainter(FUSELAGE[0].z, FUSELAGE.at(-1)!.z, 0.6, 2048, 1024);
  p.fill('#f4f5f3');
  p.sides((ctx, side) => {
    const sweep = (colour: string, low: number, high: number) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.moveTo(-2.4, low);
      ctx.bezierCurveTo(-1, low, 0.5, low - 0.05, 2, low + 0.1);
      ctx.bezierCurveTo(3, low + 0.25, 4, low + 0.6, 5.1, low + 1);
      ctx.lineTo(5.1, high + 1);
      ctx.bezierCurveTo(4, high + 0.6, 3, high + 0.22, 2, high + 0.06);
      ctx.bezierCurveTo(0.5, high - 0.05, -1, high, -2.4, high);
      ctx.fill();
    };
    sweep(NAVY, -0.95, -0.24);
    sweep(CORAL, -0.2, -0.13);
    ctx.fillStyle = NAVY;
    SkinPainter.text(ctx, side, 'TW-180S', 2.45, 0.08, 0.17);
    // Riveted skin joints.
    for (const z of [-1.75, 1.6, 2.1, 2.6, 3.0, 3.4, 3.9, 4.4]) SkinPainter.seam(ctx, z, -0.95, z, 0.95, 0.032);
    SkinPainter.seam(ctx, 1.1, -0.3, 5, -0.1, 0.032);
    SkinPainter.seam(ctx, 1.95, 0.3, 5, 0.42, 0.032);
    // Rubber seals around the windows.
    ctx.strokeStyle = '#23282c';
    ctx.lineWidth = 0.028;
    ctx.strokeRect(-0.38, 0.241, 0.74, 0.293);
    ctx.strokeRect(0.46, 0.241, 0.56, 0.293);
    ctx.strokeRect(-1.1, 0.304, 0.66, 0.7);
    ctx.strokeRect(1.3, 0.482, 0.65, 0.5);
    // Cooling louvres, cowling latches and exhaust soot.
    ctx.fillStyle = 'rgba(16,20,24,0.75)';
    for (let i = 0; i < 6; i++) ctx.fillRect(-1.62 + i * 0.055, -0.2, 0.022, 0.13);
    ctx.fillStyle = '#8b9196';
    for (const z of [-2.1, -1.8, -1.5, -1.25]) ctx.fillRect(z, 0.105, 0.05, 0.03);
    const soot = ctx.createLinearGradient(-1.4, 0, 1.4, 0);
    soot.addColorStop(0, 'rgba(30,26,22,0.4)');
    soot.addColorStop(1, 'rgba(30,26,22,0)');
    ctx.fillStyle = soot;
    ctx.fillRect(-1.4, -0.9, 2.8, 0.16);
    // Door, cowling and panel lines.
    ctx.strokeStyle = 'rgba(20,25,30,0.45)';
    ctx.lineWidth = 0.009;
    ctx.strokeRect(-0.42, -0.42, 0.86, 1.1);
    ctx.beginPath();
    for (const z of [-1.16, 1.6, 2.6, 3.4]) {
      ctx.moveTo(z, -0.95);
      ctx.lineTo(z, 0.95);
    }
    ctx.moveTo(-2.3, 0.12);
    ctx.lineTo(-1.16, 0.12);
    ctx.stroke();
    ctx.fillStyle = '#9aa0a4';
    ctx.fillRect(0.28, -0.06, 0.12, 0.025);
  });
  return p.texture();
}

function propDisc(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
  g.addColorStop(0, 'rgba(40,42,46,0.5)');
  g.addColorStop(0.75, 'rgba(50,52,56,0.28)');
  g.addColorStop(0.9, 'rgba(60,60,62,0.3)');
  g.addColorStop(0.93, 'rgba(235,180,40,0.45)');
  g.addColorStop(0.985, 'rgba(235,180,40,0.35)');
  g.addColorStop(1, 'rgba(235,180,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new CanvasTexture(c);
}

function tube(from: Vector3, to: Vector3, radius: number, material: Material, flatten = 1) {
  const dir = to.clone().sub(from);
  const mesh = solid(new CylinderGeometry(radius, radius, dir.length(), 14), material);
  mesh.scale.z = flatten;
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

export function createSwallow(): AircraftModel {
  const root = new Group();
  const white = twoSided(paint('#f4f5f3'));
  const coral = twoSided(paint(CORAL));
  const whiteSkin = twoSided(panels('#f4f5f3', 0.55, [0.12, 0.3, 0.55]));
  const navySkin = twoSided(panels(NAVY, 0.3, []));
  const coralSkin = twoSided(panels(CORAL, 0.3, []));
  const dark = matte('#1c1f23');
  const rubber = matte('#141414', 0.95);
  const chrome = metal('#d9dcdf', 0.14);
  const alloy = metal('#9da2a6', 0.35);

  const body = loftFuselage(FUSELAGE, WINDOWS);
  root.add(solid(body.skin, paint('#ffffff', { map: livery(), side: DoubleSide })));
  const windows = new Mesh(body.glass, glass(0.32, '#1a3038'));
  windows.renderOrder = 2;
  root.add(windows);

  // Cabin.
  // A simple panel for the outside view; the cockpit view has its own detailed one.
  const dashboard = new Group();
  root.add(dashboard);
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: Material, parent = root) => {
    const b = solid(new BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const seat = matte('#6b4a34', 0.7);
  box(1.0, 0.05, 2.4, 0, -0.42, 0.1, dark);
  box(0.98, 0.34, 0.12, 0, 0.22, -0.98, dark, dashboard);
  box(1.0, 0.05, 0.3, 0, 0.4, -0.95, dark, dashboard);
  for (const x of [-0.27, 0.27]) {
    for (const z of [0, 0.85]) {
      box(0.44, 0.12, 0.46, x, -0.16, z, seat);
      box(0.42, 0.62, 0.1, x, 0.17, z + 0.26, seat).rotation.x = 0.16;
      box(0.24, 0.15, 0.08, x, 0.57, z + 0.32, seat);
    }
    const yoke = solid(new TorusGeometry(0.11, 0.014, 8, 20, Math.PI), dark);
    yoke.position.set(x, 0.14, -0.72);
    yoke.rotation.z = Math.PI;
    dashboard.add(yoke, tube(new Vector3(x, 0.14, -0.72), new Vector3(x, 0.17, -0.95), 0.012, alloy));
  }

  const lens = new MeshStandardMaterial({ color: '#e9f1f5', roughness: 0.08, metalness: 0.4 });
  /** Small streamlined cover; `squash` flattens its height. */
  const pod = (length: number, radius: number, x: number, y: number, z: number, m: Material, squash = 1) => {
    const mesh = solid(teardrop(length, radius), m);
    mesh.scale.y = squash;
    mesh.position.set(x, y, z);
    root.add(mesh);
    return mesh;
  };

  // Wing, struts and tail.
  const surfaces = { ail: [] as ReturnType<typeof controlSurface>[], flap: [] as ReturnType<typeof controlSurface>[], elev: [] as ReturnType<typeof controlSurface>[] };
  for (const kind of ['right', 'left'] as const) {
    const sign = kind === 'right' ? 1 : -1;
    root.add(solid(wingPanel(kind, WING, 0, 5.5, 0, 0.72), whiteSkin));
    root.add(solid(wingPanel(kind, WING, 0, 0.62, 0.72, 1), whiteSkin));
    root.add(solid(wingPanel(kind, WING, 5.18, 5.5, 0.72, 1), white));
    const flap = controlSurface(kind, WING, 0.64, 2.75, 0.725, whiteSkin);
    const aileron = controlSurface(kind, WING, 2.77, 5.16, 0.725, navySkin);
    surfaces.flap.push(flap);
    surfaces.ail.push(aileron);
    root.add(flap.group, aileron.group);
    // Coral wing tips.
    root.add(solid(wingPanel(kind, WING.map((s) => ({ ...s, y: s.y - 0.002, z: s.z - 0.004, chord: s.chord * 1.008, t: s.t * 1.05 })), 5.17, 5.499, 0, 0.72), coral));
    const [low, high] = [new Vector3(sign * 0.54, -0.42, -0.12), new Vector3(sign * 2.55, 0.92, 0.0)];
    root.add(tube(low, high, 0.028, white, 2.6));
    // Fairings where the strut meets cabin and wing, and a short brace to the wing.
    pod(0.36, 0.05, sign * 0.565, -0.41, -0.1, white, 0.9);
    pod(0.4, 0.05, sign * 2.52, 0.9, 0.0, white, 0.7);
    root.add(tube(low.clone().lerp(high, 0.66), new Vector3(sign * 1.75, 0.93, 0.05), 0.012, white, 1.8));
    // Fillet between cabin roof and wing, blending the joint on both faces.
    const fillet = solid(teardrop(1.75, 0.07), white);
    fillet.scale.set(1.5, 0.9, 1);
    fillet.position.set(sign * 0.52, 0.885, 0.06);
    root.add(fillet);
    pod(0.62, 0.05, sign * 0.13, 0.17, 4.42, white, 1);
    // Fuel cap, hinge brackets, tie-down ring and landing light.
    const cap = solid(new CylinderGeometry(0.05, 0.05, 0.012, 20), alloy);
    cap.position.set(sign * 1.35, 1.075, -0.12);
    root.add(cap);
    for (const at of [0.9, 1.7, 2.6, 3.4, 4.3, 5.0]) pod(0.2, 0.018, sign * at, 0.905 + at * 0.022, at < 2.75 ? 0.58 : 0.5, alloy, 1);
    const landing = solid(new CapsuleGeometry(0.035, 0.2, 6, 14), lens);
    landing.rotation.z = Math.PI / 2;
    landing.position.set(sign * 3.4, 1.0, -0.475);
    root.add(landing);
    // Entry step and door handle.
    root.add(tube(new Vector3(sign * 0.5, -0.5, -0.3), new Vector3(sign * 0.72, -0.72, -0.3), 0.012, dark));
    box(0.16, 0.015, 0.12, sign * 0.74, -0.725, -0.3, dark);
    box(0.02, 0.022, 0.13, sign * 0.575, -0.04, 0.3, chrome);

    root.add(solid(wingPanel(kind, TAIL, 0, 1.72, 0, 0.58, 0), whiteSkin));
    const elevator = controlSurface(kind, TAIL, 0.1, 1.7, 0.585, navySkin, 0);
    surfaces.elev.push(elevator);
    root.add(elevator.group);
  }
  root.add(solid(wingPanel('fin', FIN, 0.2, 1.72, 0, 0.62, 0), navySkin));
  const rudder = controlSurface('fin', FIN, 0.26, 1.7, 0.625, coralSkin, 0);
  root.add(rudder.group);

  // Cowling details.
  for (const x of [-0.2, 0.2]) {
    const intake = solid(new CapsuleGeometry(0.075, 0.12, 6, 14), dark);
    intake.rotation.z = Math.PI / 2;
    intake.scale.z = 0.35;
    intake.position.set(x, 0.05, -2.355);
    root.add(intake);
  }
  root.add(tube(new Vector3(0.22, -0.42, -1.6), new Vector3(0.24, -0.72, -1.45), 0.035, alloy));
  root.add(tube(new Vector3(-1.9, 0.86, -0.4), new Vector3(-1.9, 0.72, -0.62), 0.01, chrome));
  root.add(tube(new Vector3(0, 1.0, 0.7), new Vector3(0, 1.32, 0.86), 0.008, white));
  pod(0.3, 0.035, 0, 1.0, 0.72, white, 0.8);
  root.add(tube(new Vector3(0.18, 0.98, 0.3), new Vector3(0.18, 1.14, 0.38), 0.006, white));
  // Rubber lip behind the spinner, air filter and landing light in the lower cowling.
  const lip = solid(new TorusGeometry(0.2, 0.018, 10, 36), dark);
  lip.position.set(0, 0.02, -2.352);
  root.add(lip);
  const filter = box(0.2, 0.09, 0.03, 0, -0.17, -2.335, dark);
  filter.rotation.x = -0.12;

  // Propeller.
  const prop = new Group();
  prop.position.set(0, 0.02, -2.5);
  const blade = bladeGeometry(0.1, 0.95, (f) => 0.09 + 0.075 * Math.sin(Math.PI * Math.min(1, f * 0.9 + 0.12)), (f) => (62 - 44 * f) * DEG, 0.13);
  const tip = bladeGeometry(0.86, 0.952, (f) => 0.115 - 0.05 * f, () => 18 * DEG, 0.16);
  const yellow = matte('#e3ab25', 0.5);
  const bladeMeshes: Mesh[] = [];
  for (const angle of [0, Math.PI]) {
    for (const [g, m] of [[blade, dark], [tip, yellow]] as const) {
      const mesh = solid(g, twoSided(m.clone()));
      mesh.rotation.z = angle;
      bladeMeshes.push(mesh);
      prop.add(mesh);
    }
  }
  const spinnerProfile = Array.from({ length: 13 }, (_, i) => {
    const f = i / 12;
    return new Vector2(0.19 * Math.sqrt(1 - (1 - f) ** 2.2), f * 0.34);
  });
  const spinner = solid(new LatheGeometry(spinnerProfile, 36), twoSided(chrome.clone()));
  spinner.rotation.x = Math.PI / 2;
  spinner.position.z = -0.2;
  prop.add(spinner);
  root.add(prop);
  const disc = new Mesh(
    new CircleGeometry(0.96, 48),
    new MeshBasicMaterial({ map: propDisc(), transparent: true, side: DoubleSide, depthWrite: false }),
  );
  disc.position.copy(prop.position);
  disc.renderOrder = 3;
  root.add(disc);

  // Fixed landing gear with wheel fairings.
  const wheels: Group[] = [];
  const wheel = (x: number, z: number, r: number) => {
    const g = new Group();
    const tyre = solid(new TorusGeometry(r * 0.68, r * 0.32, 14, 28), rubber);
    tyre.rotation.y = Math.PI / 2;
    const hub = solid(new CylinderGeometry(r * 0.45, r * 0.45, 0.09, 18), alloy);
    hub.rotation.z = Math.PI / 2;
    // Wheel cover with a pointed tail, a painted stripe and the tyre showing below.
    const fairing = solid(teardrop(1.02, 0.135), white);
    fairing.scale.set(0.92, 1.3, 1);
    fairing.position.set(0, 0.075, -0.03);
    const stripe = solid(teardrop(1.03, 0.1355), coral);
    stripe.scale.set(0.925, 0.28, 1);
    stripe.position.set(0, 0.075, -0.03);
    const bolt = solid(new CylinderGeometry(0.03, 0.03, 0.262, 14), alloy);
    bolt.rotation.z = Math.PI / 2;
    g.add(tyre, hub, fairing, stripe, bolt);
    g.position.set(x, -1.31 + r, z);
    root.add(g);
    wheels.push(g);
    return g;
  };
  wheel(0, -1.6, 0.19);
  // Nose leg: painted cylinder, polished piston, fork and scissor links.
  root.add(tube(new Vector3(0, -0.4, -1.55), new Vector3(0, -0.76, -1.575), 0.048, white));
  root.add(tube(new Vector3(0, -0.74, -1.574), new Vector3(0, -0.98, -1.594), 0.032, chrome));
  root.add(tube(new Vector3(0, -0.74, -1.574), new Vector3(0, -0.765, -1.576), 0.056, alloy));
  root.add(tube(new Vector3(0, -0.72, -1.53), new Vector3(0, -0.83, -1.44), 0.013, alloy, 2.2));
  root.add(tube(new Vector3(0, -0.83, -1.44), new Vector3(0, -0.95, -1.55), 0.013, alloy, 2.2));
  pod(0.5, 0.1, 0, -0.5, -1.56, white, 0.7);
  for (const x of [-1.3, 1.3]) {
    wheel(x, 0.45, 0.21);
    // Tapered steel spring leg, with covers at both ends.
    const [hip, foot] = [new Vector3(Math.sign(x) * 0.38, -0.48, 0.4), new Vector3(x * 0.985, -1.06, 0.45)];
    const spring = tube(hip, foot, 0.035, white, 2.4);
    spring.geometry.dispose();
    spring.geometry = new CylinderGeometry(0.024, 0.04, hip.distanceTo(foot), 18);
    root.add(spring);
    pod(0.62, 0.08, Math.sign(x) * 0.43, -0.5, 0.42, white, 0.6);
    pod(0.34, 0.06, x * 0.96, -1.03, 0.45, white, 0.9);
  }

  const lamps: Lamps = {
    steady: [lamp('#ff2a20', 0.35, -5.52, 1.07, -0.1), lamp('#25ff5a', 0.35, 5.52, 1.07, -0.1), lamp('#ffffff', 0.25, 0, 0.3, 5.1)],
    strobes: [lamp('#ffffff', 0.9, -5.5, 1.1, 0), lamp('#ffffff', 0.9, 5.5, 1.1, 0)],
    beacons: [lamp('#ff3020', 0.6, 0, 1.78, 4.95)],
  };
  root.add(...lamps.steady, ...lamps.strobes, ...lamps.beacons);

  let spin = 0;
  return {
    root,
    exterior: [dashboard],
    createCockpit: () => createSwallowCockpit(FUSELAGE, WINDOWS),
    animate(data, s, dt, time) {
      // Slow the visible rotation at speed so it does not flicker against the frame rate.
      const rps = data.engine * 45;
      spin += Math.min(rps, 6) * 2 * Math.PI * dt;
      prop.rotation.z = -spin;
      const blur = Math.min(1, Math.max(0, (rps - 3) / 6));
      (disc.material as MeshBasicMaterial).opacity = blur;
      disc.visible = blur > 0;
      for (const m of bladeMeshes) {
        const mat = m.material as MeshBasicMaterial;
        mat.transparent = blur > 0;
        mat.opacity = 1 - 0.85 * blur;
      }
      deflect(surfaces.ail[0], -s.roll * 18 * DEG);
      deflect(surfaces.ail[1], s.roll * 18 * DEG);
      for (const f of surfaces.flap) deflect(f, s.flaps * 32 * DEG);
      for (const e of surfaces.elev) deflect(e, -s.pitch * 24 * DEG);
      deflect(rudder, s.yaw * 20 * DEG);
      animateLamps(lamps, time);
    },
  };
}
