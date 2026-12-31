import { useEffect, useRef, useState } from 'react';
import type { AircraftConfig } from '../../game/aircraft/config';
import { visibilityText } from '../../game/weather/weather';
import { keyHelp } from '../../game/controls/bindings';
import { controls, hintFor } from '../../game/controls/store';
import type { Game, GameStatus } from '../../game/Game';
import type { FlightData } from '../../game/physics/FlightModel';
import { MapPanel } from '../map/MapPanel';
import { MissionPanel, missionHint } from './MissionPanel';
import { PFD_HEIGHT, PFD_WIDTH, drawPfd } from './drawPfd';

function Gauge({ label, value, text }: { label: string; value: number; text: string }) {
  return (
    <div className="gauge">
      <span>{label}</span>
      <div className="gauge-bar"><i style={{ width: `${Math.round(value * 100)}%` }} /></div>
      <b>{text}</b>
    </div>
  );
}

/** Next useful action for a new pilot, based on the current flight state. */
function hint(d: FlightData, cfg: AircraftConfig): string | null {
  const s = cfg.speeds;
  if (d.onGround && d.groundSpeedKt < 5 && d.throttle < 0.5) return `按住 ${hintFor('throttleUp')} 將油門推到底，開始滑跑`;
  if (d.onGround && d.throttle > 0.5 && d.iasKt < s.rotate) return `保持跑道中心，到 ${s.rotate} 節時拉桿`;
  if (d.onGround && d.throttle > 0.5) return `拉桿（${hintFor('pitchUp')}）離地`;
  if (!d.onGround && d.aglFt < 1500 && d.gear > 0.9 && cfg.gear.retractable && d.verticalSpeedFpm > 300) return `正爬升，按 ${hintFor('gear')} 收起落架`;
  if (!d.onGround && d.flaps > 0 && d.iasKt > s.climb && d.verticalSpeedFpm > 0) return `速度足夠，按 ${hintFor('flapsUp')} 收襟翼`;
  return null;
}

function warning(d: FlightData, cfg: AircraftConfig): string | null {
  if (d.stalled) return '失速';
  if (d.stallWarning) return '失速警告';
  if (d.overspeed) return '超速';
  if (cfg.gear.retractable && d.gear < 0.9 && d.aglFt < 500 && d.verticalSpeedFpm < -200) return '起落架未放下';
  if (!d.onGround && d.aglFt < 1000 && d.verticalSpeedFpm < -2500) return '拉起';
  return null;
}

export function Hud({ game, status }: { game: Game; status: GameStatus }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<FlightData>(game.data);
  const [perf, setPerf] = useState('');

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    // One canvas pixel per screen pixel, whatever the size of the display, browser zoom or monitor.
    const fit = (width: number, height: number) => {
      if (!width || !height || (c.width === width && c.height === height)) return;
      c.width = width;
      c.height = height;
      ctx.setTransform(width / PFD_WIDTH, 0, 0, height / PFD_HEIGHT, 0, 0);
      drawPfd(ctx, game.data, game.cfg);
    };
    const observer = new ResizeObserver(([entry]) => {
      const exact = entry.devicePixelContentBoxSize?.[0];
      const ratio = window.devicePixelRatio;
      fit(exact?.inlineSize ?? Math.round(entry.contentRect.width * ratio), exact?.blockSize ?? Math.round(entry.contentRect.height * ratio));
    });
    try {
      observer.observe(c, { box: 'device-pixel-content-box' });
    } catch {
      // Safari only reports CSS pixels.
      observer.observe(c);
    }
    let last = 0;
    game.onFrame = (g) => {
      if (!g.status.inside) drawPfd(ctx, g.data, g.cfg);
      const now = performance.now();
      // The text panels only need a few updates per second.
      if (now - last > 120) {
        last = now;
        setData(g.data);
        setPerf(`${g.pacer.fps ? g.pacer.fps.toFixed(0) : '--'} FPS · ${Math.round(g.pacer.scale * 100)}%`);
      }
    };
    return () => {
      observer.disconnect();
      game.onFrame = null;
    };
  }, [game]);

  const { cfg } = game;
  const jet = cfg.engine.kind === 'jet';
  const warn = warning(data, cfg);
  const tip = status.phase === 'flying' && !warn && !status.help ? (game.run && missionHint(game.run, data, cfg)) ?? game.taxiHint() ?? hint(data, cfg) : null;
  const gearText = data.gear > 0.99 ? '放下' : data.gear < 0.01 ? '收起' : '運作中';

  return (
    <div className="hud">
      <div className="hud-top">
        <span>{cfg.name}</span>
        <span>{status.camera}</span>
        <span>{game.weather.label} · 能見度 {visibilityText(game.weather)}</span>
        <span className={status.assist ? 'on' : 'off'}>飛行輔助 {status.assist ? '開' : '關'}</span>
        <span className="num">{perf}</span>
        <button className={status.map ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => game.toggleMap()}>{hintFor('map')} 地圖</button>
        <button className={status.sound ? 'on' : 'off'} onMouseDown={(e) => e.preventDefault()} onClick={() => game.toggleSound()}>{hintFor('sound')} 聲音{status.sound ? '開' : '關'}</button>
        <span>{hintFor('help')} 操作說明</span>
      </div>
      {status.offline && <div className="notice">地形資料無法載入，目前以簡化地面飛行。請檢查網路連線。</div>}
      {warn && <div className="warning" role="alert">{warn}</div>}
      {tip && <div className="tip">{tip}</div>}
      {game.run && !status.result && <MissionPanel run={game.run} data={data} />}
      {status.map && !status.result && <MapPanel game={game} />}
      <canvas ref={canvas} className="pfd" hidden={status.inside} aria-label="主飛行顯示器" />
      <div className="systems" hidden={status.inside}>
        <Gauge label="油門" value={data.throttle} text={`${Math.round(data.throttle * 100)}%`} />
        <Gauge
          label={jet ? 'N1' : '轉速'}
          value={data.engine}
          text={jet ? `${data.engineSpeed.toFixed(0)}%` : `${Math.round(data.engineSpeed / 10) * 10}`}
        />
        <Gauge label="燃油" value={data.fuelKg / cfg.fuelCapacity} text={`${data.fuelKg.toFixed(0)} kg`} />
        <div className="states">
          <span className={data.flaps > 0 ? 'lit' : ''}>襟翼 {data.flapLabel}</span>
          {cfg.gear.retractable && <span className={data.gear > 0.99 ? 'lit' : data.gear > 0.01 ? 'busy' : ''}>起落架 {gearText}</span>}
          {cfg.spoilers && <span className={data.spoilers > 0.05 ? 'busy' : ''}>減速板 {data.spoilers > 0.05 ? '開' : '收'}</span>}
          <span className={data.brake > 0.1 ? 'busy' : ''}>煞車 {data.brake > 0.1 ? '作用' : '鬆開'}</span>
        </div>
      </div>
      {status.help && (
        <dl className="help">
          {keyHelp(controls.get().keys).map(([key, action]) => (
            <div key={key}><dt>{key}</dt><dd>{action}</dd></div>
          ))}
        </dl>
      )}
    </div>
  );
}
