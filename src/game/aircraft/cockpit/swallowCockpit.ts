import {
  BackSide, BoxGeometry, CircleGeometry, CylinderGeometry, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, Shape, SphereGeometry, TorusGeometry,
} from 'three';
import type { Material } from 'three';
import { loftFuselage, solid } from '../../../rendering/geometry';
import type { LoftOptions, Station } from '../../../rendering/geometry';
import { matte, metal } from '../../../rendering/materials';
import { clamp } from '../../physics/math';
import { AIRCRAFT } from '../config';
import { gpsDisplay } from './displays';
import { AIRSPEED, ALTIMETER, FUEL, TACHOMETER, VSI, needleAngle, turnNeedle } from './gaugeMath';
import type { Scale } from './gaugeMath';
import { INK, PanelLights, dialFace, faceText, gaugeBody, hub, needle, paintFace, point } from './gauges';
import type { DialSpec } from './gauges';
import { eyeFromModel } from './types';
import type { Cockpit } from './types';

const PANEL_Z = -0.92;
const R = 0.055;
const COLUMNS = [-0.405, -0.28, -0.155, -0.03];
const ROWS = [0.3, 0.17];
const FLAPS: Scale = { min: 0, max: 30, from: -90, to: 90 };
/** Degrees of pitch painted on the attitude ball, top to bottom. */
const BALL_RANGE = 160;
const BALL_VISIBLE = 44;

function attitudeBall() {
  const t = paintFace((ctx) => {
    // One unit is half the canvas, i.e. half of BALL_RANGE.
    const y = (deg: number) => -deg / (BALL_RANGE / 2);
    ctx.fillStyle = '#2a7cc4';
    ctx.fillRect(-1, -1, 2, 1);
    ctx.fillStyle = '#74492a';
    ctx.fillRect(-1, 0, 2, 1);
    ctx.fillStyle = INK;
    ctx.fillRect(-1, -0.006, 2, 0.012);
    // The texture is stretched sideways when mapped, so widths are in face units.
    for (let p = -60; p <= 60; p += 5) {
      if (p === 0) continue;
      const w = p % 10 === 0 ? 0.3 : 0.15;
      ctx.fillRect(-w, y(p) - 0.003, w * 2, 0.006);
    }
  }, 1024);
  t.repeat.y = BALL_VISIBLE / BALL_RANGE;
  return t;
}

function headingCard(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = INK;
  for (let h = 0; h < 360; h += 5) {
    ctx.save();
    ctx.rotate((h * Math.PI) / 180);
    ctx.fillRect(-0.01, -0.94, 0.02, h % 10 === 0 ? 0.14 : 0.08);
    if (h % 30 === 0) {
      const text = ({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[h] ?? String(h / 10);
      faceText(ctx, text, 0, -0.64, 0.24);
    }
    ctx.restore();
  }
}

export function createSwallowCockpit(stations: Station[], windows: LoftOptions): Cockpit {
  const cfg = AIRCRAFT.swallow;
  const root = new Group();
  const lights = new PanelLights();
  const panelPaint = matte('#74797c', 0.8);
  const dark = matte('#1b1d20', 0.9);
  const trim = matte('#b9b4a8', 0.95);
  const alloy = metal('#9da2a6', 0.35);

  const lining = loftFuselage(stations, { ...windows, range: [-1.1, 1.95], inset: 0.018 }).skin;
  const liningPaint = trim.clone();
  liningPaint.side = BackSide;
  root.add(solid(lining, liningPaint));

  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: Material, parent: Group = root) => {
    const b = solid(new BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  box(1, 0.5, 0.1, 0, 0.145, PANEL_Z - 0.05, panelPaint);
  box(0.8, 0.75, 0.02, 0, -0.1, -1.1, dark);
  // Glareshield, narrower at the front to follow the fuselage.
  const shelf = new Shape();
  shelf.moveTo(-0.5, 0.85);
  shelf.lineTo(0.5, 0.85);
  shelf.lineTo(0.42, 1.0);
  shelf.lineTo(0.3, 1.1);
  shelf.lineTo(-0.3, 1.1);
  shelf.lineTo(-0.42, 1.0);
  const glare = solid(new ExtrudeGeometry(shelf, { depth: 0.022, bevelEnabled: false }), dark);
  glare.rotation.x = -Math.PI / 2;
  glare.position.y = 0.392;
  root.add(glare);

  const mount = (g: Group, x: number, y: number) => {
    g.position.set(x, y, PANEL_Z + 0.001);
    root.add(g);
    return g;
  };
  const white = lights.ink(INK);
  const orange = lights.ink('#f59a23');
  const dial = (x: number, y: number, spec: DialSpec, radius = R) => {
    const g = mount(gaugeBody(radius, lights.face(dialFace(spec))), x, y);
    const n = needle(radius * 0.8, radius * 0.1, white);
    g.add(n, hub(radius * 0.13));
    return n;
  };

  const airspeed = dial(COLUMNS[0], ROWS[0], {
    scale: AIRSPEED, minor: 10, major: 20, label: String, title: '空速', unit: 'KNOTS', redline: cfg.speeds.never,
    // Stall speeds follow from the wing data: about 50 kt clean and 42 kt with full flaps.
    arcs: [[42, 85, '#f2f2ea', 0.88], [50, 128, '#2fae5b'], [128, cfg.speeds.never, '#e8c22e']],
  });

  const attitude = mount(gaugeBody(R, lights.face(paintFace((ctx) => {
    ctx.fillStyle = INK;
    for (const a of [-60, -30, -20, -10, 0, 10, 20, 30, 60]) {
      ctx.save();
      ctx.rotate((a * Math.PI) / 180);
      ctx.fillRect(-0.015, -0.97, 0.03, a % 30 === 0 ? 0.16 : 0.1);
      ctx.restore();
    }
  }))), COLUMNS[1], ROWS[0]);
  const horizon = attitudeBall();
  const ball = new Mesh(new CircleGeometry(R * 0.8, 48), lights.face(horizon));
  ball.position.z = 0.002;
  const bank = needle(R * 0.13, R * 0.12, white, 0.0005);
  bank.position.y = R * 0.66;
  ball.add(bank);
  attitude.add(ball);
  for (const side of [-1, 1]) {
    const wing = new Mesh(new BoxGeometry(R * 0.36, R * 0.055, 0.001), orange);
    wing.position.set(side * R * 0.38, 0, 0.004);
    attitude.add(wing);
  }
  const dot = new Mesh(new CircleGeometry(R * 0.05, 16), orange);
  dot.position.z = 0.004;
  attitude.add(dot);

  const altimeter = mount(gaugeBody(R, lights.face(dialFace({
    scale: { min: 0, max: 10, from: 0, to: 360 }, minor: 0.2, major: 1, label: (v) => (v > 9.5 ? '' : v.toFixed(0)), title: '高度', unit: '100 FT',
  }))), COLUMNS[2], ROWS[0]);
  const thousands = needle(R * 0.5, R * 0.15, white, 0.003);
  const hundreds = needle(R * 0.84, R * 0.08, white, 0.0042);
  altimeter.add(thousands, hundreds, hub(R * 0.12, 0.0052));

  const turn = mount(gaugeBody(R, lights.face(paintFace((ctx) => {
    ctx.fillStyle = INK;
    for (const a of [-110, -90, 90, 110]) {
      ctx.save();
      ctx.rotate((a * Math.PI) / 180);
      ctx.fillRect(-0.025, -0.95, 0.05, 0.2);
      ctx.restore();
    }
    faceText(ctx, '轉彎', 0, -0.55, 0.14);
    faceText(ctx, 'L', -0.62, 0.55, 0.15);
    faceText(ctx, 'R', 0.62, 0.55, 0.15);
    ctx.fillRect(-0.4, 0.42, 0.8, 0.22);
    ctx.fillStyle = '#0c0d0f';
    ctx.fillRect(-0.15, 0.42, 0.02, 0.22);
    ctx.fillRect(0.13, 0.42, 0.02, 0.22);
  }))), COLUMNS[0], ROWS[1]);
  const turnPlane = new Group();
  turnPlane.position.z = 0.003;
  for (const [w, h, y] of [[1.4, 0.06, 0], [0.18, 0.18, 0], [0.4, 0.05, 0.16]]) {
    const part = new Mesh(new BoxGeometry(R * w, R * h, 0.001), white);
    part.position.y = R * y;
    turnPlane.add(part);
  }
  const slip = new Mesh(new SphereGeometry(R * 0.1, 16, 12), dark);
  slip.position.set(0, -R * 0.53, 0.001);
  turn.add(turnPlane, slip);

  const heading = mount(gaugeBody(R, lights.face(paintFace(() => {}))), COLUMNS[1], ROWS[1]);
  const card = new Mesh(new CircleGeometry(R * 0.95, 48), lights.face(paintFace(headingCard)));
  card.position.z = 0.002;
  const lubber = needle(R * 0.5, R * 0.08, orange, 0.004);
  heading.add(card, lubber);

  const climb = dial(COLUMNS[2], ROWS[1], {
    scale: VSI, minor: 100, major: 500, label: (v) => (v === -2000 ? '' : String(Math.abs(v / 100))), title: '升降', unit: '100 FT/MIN',
  });
  if (cfg.engine.kind !== 'prop') throw new Error('The Swallow panel needs a propeller engine');
  const tacho = dial(COLUMNS[3], ROWS[0], {
    scale: TACHOMETER, minor: 100, major: 500, label: (v) => String(v / 100), title: '轉速', unit: 'RPM ×100',
    arcs: [[2000, cfg.engine.maxRpm - 200, '#2fae5b']], redline: cfg.engine.maxRpm,
  });
  const fuel = dial(COLUMNS[3], ROWS[1], {
    scale: FUEL, minor: 0.25, major: 0.5, label: (v) => ['E', '½', 'F'][Math.round(v * 2)], title: '燃油', arcs: [[0, 0.1, '#e8352b']],
  });
  const flaps = dial(0.335, 0.24, {
    scale: FLAPS, minor: 10, major: 10, label: (v) => `${v}°`, title: '', unit: '襟翼',
  }, 0.038);

  const gps = gpsDisplay(0.22);
  gps.mesh.position.set(0.16, 0.24, PANEL_Z + 0.006);
  box(0.24, 0.185, 0.01, 0.16, 0.24, PANEL_Z, dark);
  root.add(gps.mesh);

  // Stall warning light above the airspeed indicator.
  const stallLamp = new MeshBasicMaterial({ color: '#3a0d0a' });
  const lampMesh = new Mesh(new BoxGeometry(0.03, 0.009, 0.006), stallLamp);
  lampMesh.position.set(-0.3425, 0.366, PANEL_Z + 0.003);
  root.add(lampMesh);

  const yokes = [-0.273, 0.273].map((x) => {
    const g = new Group();
    g.position.set(x, 0.0, 0);
    const wheel = new Group();
    const grip = solid(new TorusGeometry(0.115, 0.014, 10, 28, Math.PI), dark);
    grip.rotation.z = Math.PI;
    wheel.add(grip);
    box(0.23, 0.026, 0.03, 0, -0.03, 0, dark, wheel);
    for (const s of [-1, 1]) box(0.028, 0.09, 0.03, s * 0.115, 0.03, 0, dark, wheel);
    const shaft = solid(new CylinderGeometry(0.013, 0.013, 0.4, 14), alloy);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, -0.03, -0.21);
    g.add(wheel, shaft);
    root.add(g);
    return { g, wheel };
  });

  const throttle = new Group();
  const knob = solid(new CylinderGeometry(0.021, 0.021, 0.03, 20), dark);
  knob.rotation.x = Math.PI / 2;
  const rod = solid(new CylinderGeometry(0.006, 0.006, 0.14, 10), alloy);
  rod.rotation.x = Math.PI / 2;
  rod.position.z = -0.08;
  throttle.add(knob, rod);
  throttle.position.set(0, 0.04, 0);
  root.add(throttle);

  // Wet compass: the card stays still in space, so numbers run "backwards" like the real one.
  const compassFace = paintFace((ctx) => {
    ctx.fillStyle = INK;
    for (let h = 0; h < 360; h += 10) {
      const x = 1 - h / 180;
      ctx.fillRect(x - 0.004, 0.45, 0.008, h % 30 === 0 ? 0.4 : 0.25);
      if (h % 30 !== 0) continue;
      ctx.save();
      ctx.translate(x, 0);
      // The strip is about 8 times wider than tall.
      ctx.scale(1 / 8, 1);
      const text = ({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[h] ?? String(h / 10);
      faceText(ctx, text, 0, -0.15, 0.85);
      if (h === 0) {
        // North sits on the seam, so draw the other half too.
        ctx.translate(-16, 0);
        faceText(ctx, text, 0, -0.15, 0.85);
      }
      ctx.restore();
    }
  }, 1024);
  const compass = solid(new CylinderGeometry(0.03, 0.03, 0.024, 40, 1, true), lights.face(compassFace));
  compass.position.set(0, 0.73, -0.66);
  root.add(compass);
  box(0.075, 0.012, 0.07, 0, 0.75, -0.66, dark);
  box(0.075, 0.01, 0.07, 0, 0.711, -0.66, dark);
  box(0.0015, 0.024, 0.0015, 0, 0.73, -0.628, orange);
  box(0.012, 0.12, 0.012, 0, 0.81, -0.67, dark);

  return {
    root,
    eye: eyeFromModel(-0.273, 0.63, -0.06),
    update(f) {
      const { data: d, surfaces: s } = f;
      point(airspeed, needleAngle(AIRSPEED, d.iasKt));
      point(ball, -d.rollDeg);
      horizon.offset.y = 0.5 - horizon.repeat.y / 2 + clamp(d.pitchDeg, -58, 58) / BALL_RANGE;
      point(hundreds, ALTIMETER.hundreds(d.altitudeFt));
      point(thousands, ALTIMETER.thousands(d.altitudeFt));
      point(turnPlane, turnNeedle(d.turnRateDeg));
      slip.position.x = -clamp((d.onGround ? 0 : d.betaDeg) / 12, -1, 1) * R * 0.3;
      point(card, -d.headingDeg);
      point(climb, needleAngle(VSI, d.verticalSpeedFpm));
      point(tacho, needleAngle(TACHOMETER, d.engineSpeed));
      point(fuel, needleAngle(FUEL, d.fuelKg / cfg.fuelCapacity));
      point(flaps, needleAngle(FLAPS, d.flaps * 30));
      compass.rotation.y = (d.headingDeg * Math.PI) / 180;
      stallLamp.color.set(d.stalled || d.stallWarning ? '#ff3b2e' : '#3a0d0a');
      for (const { g, wheel } of yokes) {
        g.position.z = -0.7 + s.pitch * 0.06;
        point(wheel, s.roll * 70);
      }
      throttle.position.z = PANEL_Z + 0.12 - d.throttle * 0.085;
      lights.set(f.night);
      gps.update(f);
    },
  };
}
