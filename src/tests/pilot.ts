import type { MissionRun } from '../game/missions/MissionRun';
import { glideAltitude, headingOf, landingAxes } from '../game/missions/missions';
import type { FlightModel } from '../game/physics/FlightModel';
import { DEG, M_TO_FT, clamp, wrapPi } from '../game/physics/math';

/**
 * Test pilot that flies a whole mission through the same controls a player has. It proves that
 * every mission can be completed; it is not part of the game.
 */
export function flyMission(m: FlightModel, run: MissionRun) {
  const { cfg, input } = m;
  const d = m.data();
  const jet = cfg.engine.kind === 'jet';
  const { land, gates } = run.mission;
  const [along, across] = landingAxes(land, d.lat, d.lon);
  const landing = run.gate >= gates.length;
  // Slow down and configure early: a jet does not descend and decelerate at the same time.
  const approach = gates.length > 1 && run.gate >= gates.length - 2;
  const stick = (e: number, w: number) => (Math.abs(e) < 0.3 ? 0 : clamp(e / w, -1, 1));

  if (d.onGround) {
    input.roll = 0;
    if (landing && run.touchdown) {
      input.pitch = 0;
      input.throttle = 0;
      input.brake = 1;
      const off = wrapPi(headingOf(land) - d.headingDeg * DEG) - clamp(across * 0.01, -0.1, 0.1);
      input.yaw = clamp(off * 5, -1, 1);
    } else {
      input.brake = 0;
      input.throttle = 1;
      input.yaw = clamp(wrapPi(headingOf(run.mission.from) - d.headingDeg * DEG) * 5, -1, 1);
      input.pitch = d.iasKt > cfg.speeds.rotate ? stick((jet ? 10 : 7) - d.pitchDeg, 4) : 0;
    }
    return;
  }

  const [vn, ve] = m.velocityNed;
  const track = Math.atan2(ve, vn);
  const alt = d.altitudeFt / M_TO_FT;
  let want: number, targetAlt: number, speed: number;
  if (landing) {
    want = headingOf(land) - clamp(across * (jet ? 0.0009 : 0.002), -0.5, 0.5);
    targetAlt = glideAltitude(land, along);
    speed = cfg.speeds.approach + (jet ? 3 : 5);
  } else {
    const g = run.guidance(d);
    want = (d.headingDeg + g.turn) * DEG;
    targetAlt = gates[run.gate].alt;
    speed = jet ? (approach ? 165 : 210) : 90;
  }
  const bank = d.aglFt < 60 ? clamp(wrapPi(want - track) / DEG, -5, 5) : clamp((wrapPi(want - track) / DEG) * 1.3, -27, 27);
  input.roll = stick(bank - d.rollDeg, 8);

  const flare = landing && d.aglFt < (jet ? 40 : 14);
  const slope = landing ? -d.groundSpeedKt * 5.3 : 0;
  const fpm = flare ? (jet ? -170 : -110) : clamp(slope + (targetAlt - alt) * (jet ? 14 : 12), jet ? -1700 : -900, jet ? 2200 : 700);
  // Pitch is flight path plus angle of attack, so this holds the wanted path without a steady error.
  const path = fpm / (Math.max(40, d.groundSpeedKt) * 101.3) / DEG;
  const miss = clamp((fpm - d.verticalSpeedFpm) / (jet ? 600 : 400), -2, 2);
  input.pitch = stick(clamp(path + d.alphaDeg + miss, -9, jet ? 13 : 9) - d.pitchDeg, 4);
  // Straighten the nose just before the wheels touch.
  input.yaw = flare ? clamp(wrapPi(headingOf(land) - d.headingDeg * DEG) * 3, -1, 1) : 0;
  input.throttle = flare && d.aglFt < 10 ? 0 : clamp((jet ? 0.35 : 0.42) + (speed - d.iasKt) * 0.04 + (fpm > 200 ? 0.4 : 0), 0, 1);
  const down = landing || (jet && approach);
  if (down) {
    input.gearDown = true;
    input.flapDetent = d.iasKt < (jet ? 215 : 90) ? cfg.flaps.detents.length - (landing ? 1 : 2) : input.flapDetent;
  } else if (d.aglFt > 300) {
    input.gearDown = false;
    input.flapDetent = 0;
  }
}
