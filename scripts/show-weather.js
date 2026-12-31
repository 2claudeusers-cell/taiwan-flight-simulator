// Development aid: switches weather, time and height of a running flight for screenshots.
// Usage in the browser console:  (await import('/scripts/show-weather.js')).show(window.__tfs, 'rain', { hour: 9, alt: 900 })
import { WEATHER } from '/src/game/weather/weather.ts';

export async function show(g, id, { hour = 9.5, alt, wait = 2500 } = {}) {
  const w = WEATHER[id];
  g.weather = w;
  g.flight.grip = w.grip;
  g.world.setWeather(w, g.flight.wind.from, g.flight.wind.speed);
  g.world.setTime(hour);
  if (alt !== undefined) g.flight.alt = alt;
  await new Promise((r) => setTimeout(r, wait));
  return `${w.label} ${g.status.phase} ${g.pacer.fps.toFixed(0)} FPS ${Math.round(g.pacer.scale * 100)}% alt ${g.flight.alt.toFixed(0)} m`;
}
