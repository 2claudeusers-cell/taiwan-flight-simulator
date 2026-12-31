import { useEffect, useRef } from 'react';
import { AIRCRAFT } from '../../game/aircraft/config';
import type { AircraftId } from '../../game/aircraft/config';
import { createStrait200 } from '../../game/aircraft/models/strait200';
import { createSwallow } from '../../game/aircraft/models/swallow';
import { FlightModel } from '../../game/physics/FlightModel';
import { quatFromEuler } from '../../game/physics/math';
import { AircraftLayer } from '../../rendering/AircraftLayer';

/** Live 3D preview of the selected aircraft. Drag to turn it. */
export function Hangar({ aircraft }: { aircraft: AircraftId }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current!;
    const cfg = AIRCRAFT[aircraft];
    const layer = new AircraftLayer(el);
    const model = aircraft === 'swallow' ? createSwallow() : createStrait200();
    const flight = new FlightModel(cfg);
    flight.spawn({ lat: 0, lon: 0, alt: FlightModel.restHeight(cfg), heading: 0, speed: 0 });
    flight.step(1 / 120);
    const data = flight.data();
    layer.setModel(model, cfg.aero.b);
    layer.setShadowMap(2048);
    layer.setResolution(Math.min(window.devicePixelRatio, 2));
    layer.setAttitude(quatFromEuler({ roll: 0, pitch: 0, yaw: 0 }));
    layer.setSun([-0.45, 0.35, 0.82], FlightModel.restHeight(cfg));
    layer.camera.fov = 28;

    let angle = 2.45;
    let raf = 0;
    let last = performance.now();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      if (!still && !dragging) angle += dt * 0.12;
      model.animate(data, flight.surfaces, dt, now / 1000);
      const aspect = el.clientWidth / Math.max(1, el.clientHeight);
      const d = cfg.aero.b * 2.25 * Math.max(1, 1.45 / aspect);
      layer.camera.position.set(Math.sin(angle) * d, d * 0.09, Math.cos(angle) * d);
      layer.camera.lookAt(0, d * 0.035, 0);
      layer.resize();
      layer.render();
    };
    let dragging = false;
    const down = (e: PointerEvent) => {
      dragging = true;
      el.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (dragging) angle -= e.movementX * 0.008;
    };
    const up = () => (dragging = false);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      layer.destroy();
    };
  }, [aircraft]);

  return <div ref={host} className="hangar" aria-label={`${AIRCRAFT[aircraft].name} 3D 預覽`} />;
}
