// Development aid: flies the aircraft with real keyboard events, faster than real time.
// Usage in the browser console:  const p = (await import('/scripts/test-pilot.js')).create(window.__tfs)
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