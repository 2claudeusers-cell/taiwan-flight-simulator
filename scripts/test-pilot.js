// Development aid: flies the aircraft with real keyboard events, faster than real time.
// Usage in the browser console:  const p = (await import('/scripts/test-pilot.js')).create(window.__tfs)
import { toLayout } from '/src/game/airport/taxi.ts';

/** Splits a flat x, y path into points at even spacing. */
export function densify(p, spacing) {
  const out = [];
  for (let i = 0; i + 3 < p.length; i += 2) {
    const n = Math.max(1, Math.round(Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]) / spacing));
    for (let k = 0; k < n; k++) out.push([p[i] + ((p[i + 2] - p[i]) * k) / n, p[i + 1] + ((p[i + 3] - p[i + 1]) * k) / n]);
  }
  return [...out, p.slice(-2)];
}

export function create(g) {
  cancelAnimationFrame(g.raf);
  const held = new Set();
  const send = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code }));
  const p = {
    log: [],
    t: 0,
    key(code, on) {
      if (on === held.has(code)) return;
      if (on) held.add(code); else held.delete(code);
      send(on ? 'keydown' : 'keyup', code);
    },
    tap(code) { send('keydown', code); send('keyup', code); },
    throttle(target) {
      p.key('KeyR', g.data.throttle < target - 0.03);
      p.key('KeyF', g.data.throttle > target + 0.03);
    },
    attitude(pitch, bank) {
      const d = g.data;
      p.key('KeyS', d.pitchDeg < pitch - 0.7);
      p.key('KeyW', d.pitchDeg > pitch + 0.7);
      p.key('KeyD', d.rollDeg < bank - 2);
      p.key('KeyA', d.rollDeg > bank + 2);
    },
    /** Steers along the lit taxi route at the given speed. Returns the metres left. */
    taxi(knots) {
      const d = g.data;
      if (!p.path) p.path = densify(g.route, 4);
      const [x, y] = toLayout(g.settings.airport, d.lat, d.lon);
      const { path } = p;
      let near = p.leg ?? 0, best = Infinity;
      for (let i = near; i < Math.min(path.length, (p.leg ?? 0) + 15); i++) {
        const l = Math.hypot(path[i][0] - x, path[i][1] - y);
        if (l < best) [best, near] = [l, i];
      }
      p.leg = near;
      const errorTo = (metres) => {
        const at = path[Math.min(path.length - 1, near + Math.round(metres / 4))];
        return (((Math.atan2(at[0] - x, at[1] - y) * 180) / Math.PI - d.headingDeg + 540) % 360) - 180;
      };
      const error = errorTo(16 + d.groundSpeedKt * 0.4);
      p.key('KeyQ', error < -3);
      p.key('KeyE', error > 3);
      const speed = Math.max(Math.abs(error), Math.abs(errorTo(60))) > 12 ? 6 : knots;
      p.key('KeyR', d.groundSpeedKt < speed - 2 && d.throttle < 0.4);
      p.key('KeyF', d.groundSpeedKt > speed && d.throttle > 0);
      p.key('Space', d.groundSpeedKt > speed + 1);
      p.off = Math.max(p.off ?? 0, best);
      return (path.length - 1 - near) * 4;
    },
    async run(label, seconds, control = () => {}) {
      for (let i = 0; i < seconds * 20 && !g.data.crashed; i++) {
        control(g.data);
        g.tick(0.05);
        p.t += 0.05;
        if (i % 4 === 0) await new Promise((r) => setTimeout(r, 4));
      }
      const d = g.data;
      p.log.push(`${label} t=${p.t.toFixed(0)}s IAS=${d.iasKt.toFixed(0)} ALT=${d.altitudeFt.toFixed(0)} AGL=${d.aglFt.toFixed(0)} VS=${d.verticalSpeedFpm.toFixed(0)} HDG=${d.headingDeg.toFixed(0)} P=${d.pitchDeg.toFixed(1)} R=${d.rollDeg.toFixed(1)} ${d.onGround ? 'GND' : 'AIR'} gear=${d.gear.toFixed(1)} flaps=${d.flapLabel} ${d.crashed ?? ''}`);
      return p.log;
    },
  };
  return p;
}