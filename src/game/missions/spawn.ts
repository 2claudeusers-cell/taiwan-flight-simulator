import { takeoffPosition } from '../airport/airports';
import { FlightModel } from '../physics/FlightModel';
import { MS_TO_KT } from '../physics/math';
import { finalPoint, runwayOf } from './missions';
import type { Mission } from './missions';

/** Places the aircraft at the start of a mission, configured for take-off or landing. Set the wind first. */
export function missionSpawn(flight: FlightModel, m: Mission) {
  const { cfg, input } = flight;
  const final = m.finalStart !== undefined;
  Object.assign(input, {
    pitch: 0, roll: 0, yaw: 0, brake: 0, spoilers: false, gearDown: true,
    throttle: final ? 0.35 : 0,
    flapDetent: final ? cfg.flaps.detents.length - 2 : cfg.flaps.takeoffDetent,
  });
  flight.fuel = cfg.startFuel;
  if (final) flight.spawn({ ...finalPoint(m.from, m.finalStart!), speed: (cfg.speeds.approach + 8) / MS_TO_KT });
  else {
    const p = takeoffPosition(runwayOf(m.from), m.from.end);
    flight.spawn({ ...p, alt: p.elevation + FlightModel.restHeight(cfg), speed: 0 });
  }
}
