import {
  BackSide, BoxGeometry, CapsuleGeometry, CylinderGeometry, ExtrudeGeometry, Group, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, Shape, TorusGeometry,
} from 'three';
import type { Material } from 'three';
import { loftFuselage, solid } from '../../../rendering/geometry';
import type { Station } from '../../../rendering/geometry';
import { matte, metal } from '../../../rendering/materials';
import { DEG } from '../../physics/math';
import { AIRCRAFT } from '../config';
import { navigationDisplay, pfdDisplay, systemsDisplay } from './displays';
import type { Display } from './displays';
import { eyeFromModel } from './types';
import type { Cockpit } from './types';

const PANEL_Z = -15.65;
const SEAT_X = 0.53;
/** Window openings: z from/to, then degrees from the top of the fuselage from/to. */
const PANES = [[-16.05, -15.3, 3, 30], [-15.95, -15.3, 33, 54], [-15.2, -14.5, 33, 60]];

export function createStraitCockpit(stations: Station[]): Cockpit {
  const cfg = AIRCRAFT.strait200;
  const root = new Group();
  const shellPaint = matte('#8b939a', 0.95);
  shellPaint.side = BackSide;
  const panel = matte('#77828a', 0.85);
  const dark = matte('#15181b', 0.9);
  const black = matte('#0a0b0c', 0.6);
  const light = matte('#c9cdd0', 0.6);
  const seat = matte('#2d3f4c', 0.9);
  const alloy = metal('#a9aeb2', 0.35);

  const shell = loftFuselage(stations, {
    range: [-16.25, -13.4], inset: 0.04, around: 120, along: 110, lines: [-16.25, -13.4, ...PANES.flatMap(([a, b]) => [a, b])],
    isGlass: (z, phi) => {
      const a = Math.abs(phi - Math.PI) / DEG;
      return PANES.some(([z0, z1, a0, a1]) => z > z0 && z < z1 && a > a0 && a < a1);
    },
  }).skin;
  root.add(solid(shell, shellPaint));

  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: Material, parent: Group = root) => {
    const b = solid(new BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  box(3.4, 0.04, 2.9, 0, -0.32, -14.8, dark);
  box(1.7, 1.3, 0.03, 0, 0.0, -16.12, dark);
  // Rear wall and door.
  box(3.6, 2.4, 0.04, 0, 0.75, -13.42, panel);
  box(0.75, 1.8, 0.02, 0, 0.6, -13.45, light);

  // Main panel and glareshield.
  box(2.1, 0.62, 0.08, 0, 0.37, PANEL_Z - 0.04, panel);
  const shelf = new Shape();
  shelf.moveTo(-1.04, 15.55);
  shelf.lineTo(1.04, 15.55);
  shelf.lineTo(0.74, 15.98);
  shelf.lineTo(-0.74, 15.98);
  const glare = solid(new ExtrudeGeometry(shelf, { depth: 0.035, bevelEnabled: false }), dark);
  glare.rotation.x = -Math.PI / 2;
  glare.position.y = 0.67;
  root.add(glare);

  const displays: Display[] = [];
  const screen = (mesh: Mesh, w: number, h: number, x: number, y = 0.49) => {
    box(w + 0.022, h + 0.022, 0.016, x, y, PANEL_Z + 0.002, black);
    mesh.position.set(x, y, PANEL_Z + 0.0115);
    root.add(mesh);
  };
  const pfd = pfdDisplay(0.29, cfg);
  const nav = navigationDisplay(0.25);
  const systems = systemsDisplay(0.25, cfg);
  displays.push(pfd, nav, systems);
  const pfdHeight = pfd.mesh.geometry.parameters.height;
  screen(pfd.mesh, 0.29, pfdHeight, -0.72);
  screen(nav.mesh, 0.25, 0.25, -0.41);
  screen(systems.mesh, 0.25, 0.25, 0);
  screen(nav.repeat(), 0.25, 0.25, 0.41);
  screen(pfd.repeat(), 0.29, pfdHeight, 0.72);

  // Warning light in front of each pilot.
  const warning = new MeshBasicMaterial({ color: '#33100d' });
  for (const x of [-SEAT_X, SEAT_X]) {
    const lampMesh = new Mesh(new BoxGeometry(0.05, 0.018, 0.012), warning);
    lampMesh.position.set(x, 0.688, -15.546);
    root.add(lampMesh);
  }

  // Landing gear lever, right of the centre screen.
  const gear = new Group();
  gear.position.set(0.2, 0.5, PANEL_Z);
  box(0.035, 0.15, 0.006, 0.2, 0.5, PANEL_Z + 0.002, black);
  box(0.01, 0.01, 0.07, 0, 0, 0.035, alloy, gear);
  const gearKnob = solid(new CylinderGeometry(0.018, 0.018, 0.022, 20), light);
  gearKnob.rotation.z = Math.PI / 2;
  gearKnob.position.z = 0.075;
  gear.add(gearKnob);
  root.add(gear);

  // Centre pedestal.
  box(0.46, 0.46, 1.0, 0, -0.08, -15.1, panel);
  box(0.4, 0.012, 0.92, 0, 0.155, -15.1, dark);
  const lever = (x: number, z: number, length: number, knob: Mesh) => {
    const g = new Group();
    g.position.set(x, 0.12, z);
    box(0.014, length, 0.022, 0, length / 2, 0, alloy, g);
    knob.position.y = length;
    g.add(knob);
    root.add(g);
    box(0.022, 0.004, 0.2, x, 0.163, z, black);
    return g;
  };
  const roller = (r: number, w: number, m: Material) => {
    const k = solid(new CylinderGeometry(r, r, w, 18), m);
    k.rotation.z = Math.PI / 2;
    return k;
  };
  const throttles = [-0.035, 0.035].map((x) => lever(x, -15.2, 0.16, roller(0.02, 0.055, light)));
  const speedbrake = lever(-0.14, -15.2, 0.12, roller(0.013, 0.05, black));
  const flapLever = lever(0.14, -15.2, 0.12, solid(new BoxGeometry(0.05, 0.014, 0.035), light));

  // Overhead panel.
  const overhead = new Group();
  overhead.position.set(0, 1.4, -14.8);
  overhead.rotation.x = -0.22;
  box(0.62, 0.05, 0.75, 0, 0, 0, panel, overhead);
  const knobs = new InstancedMesh(new CylinderGeometry(0.011, 0.011, 0.02, 12), black, 70);
  const m = new Matrix4();
  for (let i = 0; i < 70; i++) knobs.setMatrixAt(i, m.makeTranslation(-0.27 + (i % 10) * 0.06, -0.034, -0.3 + Math.floor(i / 10) * 0.1));
  overhead.add(knobs);
  root.add(overhead);

  // Side consoles with sidesticks, which follow the control inputs.
  const sticks = [-1, 1].map((side) => {
    box(0.3, 0.34, 1.1, side * 1.04, 0.13, -15.0, panel);
    const g = new Group();
    g.position.set(side * 0.98, 0.3, -15.2);
    const grip = solid(new CapsuleGeometry(0.021, 0.09, 6, 14), black);
    grip.position.y = 0.085;
    const boot = solid(new CylinderGeometry(0.018, 0.045, 0.035, 20), dark);
    g.add(grip, boot);
    root.add(g);
    return g;
  });

  for (const x of [-SEAT_X, SEAT_X]) {
    box(0.5, 0.14, 0.5, x, 0.08, -14.9, seat);
    box(0.5, 0.72, 0.12, x, 0.48, -14.58, seat).rotation.x = 0.12;
    box(0.28, 0.18, 0.09, x, 0.94, -14.52, seat);
    const rail = solid(new TorusGeometry(0.03, 0.01, 8, 16), alloy);
    rail.position.set(x, 0.0, -14.63);
    root.add(rail);
  }

  return {
    root,
    eye: eyeFromModel(-SEAT_X, 0.97, -14.97),
    update(f) {
      const { data: d, surfaces: s } = f;
      for (const t of throttles) t.rotation.x = (24 - d.throttle * 50) * DEG;
      speedbrake.rotation.x = (-22 + d.spoilers * 44) * DEG;
      flapLever.rotation.x = (-22 + d.flaps * 44) * DEG;
      gear.position.y = 0.5 + (0.5 - d.gear) * 0.1;
      for (const g of sticks) g.rotation.set(s.pitch * 14 * DEG, 0, -s.roll * 16 * DEG);
      warning.color.set(d.stalled || d.stallWarning || d.overspeed ? '#ff3b2e' : '#33100d');
      // At most one screen per frame, the longest-waiting first.
      let free = true;
      for (const x of [...displays]) {
        if (!x.update(f, free)) continue;
        free = false;
        displays.push(...displays.splice(displays.indexOf(x), 1));
      }
    },
  };
}
