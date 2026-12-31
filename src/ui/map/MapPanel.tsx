import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { AIRPORTS } from '../../game/airport/airports';
import { hintFor } from '../../game/controls/store';
import type { Game } from '../../game/Game';
import type { NavInfo } from '../../game/navigation/navigation';
import { ReliefTiles } from './ReliefTiles';
import { airportAt, drawMap } from './drawMap';
import { MAX_ZOOM, MIN_ZOOM, limit, pan, toWorld, wholeIsland, zoomAt } from './view';
import type { MapView } from './view';

const FRAME_MS = 33;

function summary(nav: NavInfo): string {
  const km = nav.distanceNm * 1.852;
  const minutes = nav.minutes === null ? '' : nav.minutes < 1 ? ' · 不到 1 分鐘' : ` · 約 ${Math.round(nav.minutes)} 分鐘`;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} 公里 · 方位 ${String(Math.round(nav.bearingDeg) % 360).padStart(3, '0')}°${minutes}`;
}

/** Map beside the view; the flight goes on while it is open. */
export function MapPanel({ game }: { game: Game }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<MapView>({ x: 0, y: 0, zoom: 10.5 });
  const following = useRef(true);
  const size = useRef({ width: 1, height: 1, ratio: 1 });
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [follow, setFollow] = useState(true);
  const [nav, setNav] = useState<NavInfo>(() => game.nav());

  const setFollowing = (on: boolean) => {
    following.current = on;
    setFollow(on);
  };

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    const tiles = new ReliefTiles((level, x, y) => game.world.terrain.mapTile(level, x, y));
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const ratio = window.devicePixelRatio;
      size.current = { width, height, ratio };
      c.width = Math.max(1, Math.round(width * ratio));
      c.height = Math.max(1, Math.round(height * ratio));
    });
    observer.observe(c);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const change = -Math.sign(e.deltaY) * Math.min(0.5, Math.abs(e.deltaY) / 250);
      // While following, the aircraft stays in the middle.
      if (following.current) view.current = zoomAt(view.current, change);
      else view.current = zoomAt(view.current, change, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
    };
    c.addEventListener('wheel', wheel, { passive: false });

    let raf = 0, last = 0, text = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < FRAME_MS) return;
      last = now;
      if (following.current) {
        const [x, y] = toWorld(game.data.lat, game.data.lon);
        view.current = limit({ ...view.current, x, y });
      }
      drawMap(ctx, game, view.current, tiles, size.current);
      if (now - text > 500) {
        text = now;
        setNav(game.nav());
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      c.removeEventListener('wheel', wheel);
    };
  }, [game]);

  const down = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { x: e.clientX, y: e.clientY, moved: false };
  };
  const move = (e: PointerEvent) => {
    const p = press.current;
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 5) return;
    press.current = { x: e.clientX, y: e.clientY, moved: true };
    if (following.current) setFollowing(false);
    view.current = pan(view.current, dx, dy);
  };
  const up = (e: PointerEvent) => {
    const p = press.current;
    press.current = null;
    if (!p || p.moved || game.run) return;
    const r = e.currentTarget.getBoundingClientRect();
    const id = airportAt(view.current, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
    if (!id) return;
    game.setDestination(id);
    setNav(game.nav());
  };
  const zoom = (change: number) => (view.current = zoomAt(view.current, change));

  const title = game.run
    ? nav.label.startsWith('WP') ? `下一站：光圈 ${nav.label.slice(2)}` : `下一站：${AIRPORTS[nav.airport.id].name}`
    : `目的地：${nav.airport.name}`;
  return (
    // Buttons must not take the keyboard focus: the space bar is the brake.
    <section className="map" aria-label="地圖" onMouseDown={(e) => e.preventDefault()}>
      <header>
        <div><b>{title}</b><span>{summary(nav)}</span></div>
        <button aria-label="關閉地圖" title={`關閉地圖（${hintFor('map')}）`} onClick={() => game.toggleMap()}>✕</button>
      </header>
      <div className="map-body">
        <canvas
          ref={canvas} role="img" aria-label="目前位置、機場與航線"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (press.current = null)}
        />
        <div className="map-tools">
          <button aria-label="放大" disabled={view.current.zoom >= MAX_ZOOM} onClick={() => zoom(0.7)}>＋</button>
          <button aria-label="縮小" disabled={view.current.zoom <= MIN_ZOOM} onClick={() => zoom(-0.7)}>－</button>
        </div>
        <div className="map-views">
          <button aria-pressed={follow} onClick={() => setFollowing(true)}>跟隨飛機</button>
          <button onClick={() => {
            setFollowing(false);
            view.current = wholeIsland(size.current.width, size.current.height);
          }}>全臺灣</button>
        </div>
      </div>
      <footer>{game.run ? '拖曳移動，滾輪縮放' : '點機場設為目的地，拖曳移動，滾輪縮放'}</footer>
    </section>
  );
}
