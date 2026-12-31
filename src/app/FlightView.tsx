import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FlightSettings } from '../config/settings';
import { Game } from '../game/Game';
import { Hud } from '../ui/hud/Hud';
import { ResultCard } from '../ui/hud/MissionPanel';
import { ControlsPanel } from '../ui/menus/ControlsPanel';

const HEADING = { paused: '已暫停', crashed: '飛機墜毀', finished: '任務失敗' };

function Overlay({ game, onExit }: { game: Game; onExit: () => void }) {
  const status = useSyncExternalStore(game.subscribe, game.getStatus);
  const { phase, result } = status;
  const [setup, setSetup] = useState(false);
  return (
    <>
      {status.phase !== 'loading' && <Hud game={game} status={status} />}
      {status.phase === 'loading' && (
        <div className="loading" role="status">
          <div className="loading-bar"><i /></div>
          <p>{status.progress}</p>
        </div>
      )}
      {setup && <ControlsPanel onClose={() => setSetup(false)} />}
      {!setup && (phase === 'paused' || phase === 'crashed' || phase === 'finished') && (
        <div className="dialog" role="dialog" aria-modal="true">
          <h2>{result?.success ? '任務完成' : HEADING[phase]}</h2>
          {result ? <ResultCard result={result} record={status.record} /> : phase === 'crashed' && <p>{game.flight.crashed}</p>}
          {phase === 'paused' && <button autoFocus onClick={() => game.resume()}>繼續飛行</button>}
          <button autoFocus={phase !== 'paused'} onClick={() => game.restart()}>{game.run ? '再試一次' : '重新開始'}</button>
          <button onClick={() => setSetup(true)}>操控設定</button>
          <button onClick={onExit}>回到主選單</button>
        </div>
      )}
    </>
  );
}

export function FlightView({ settings, onExit }: { settings: FlightSettings; onExit: () => void }) {
  const globe = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const credits = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let g: Game;
    try {
      g = new Game(globe.current!, overlay.current!, credits.current!);
      g.start(settings);
    } catch (e) {
      console.error(e);
      setError('無法啟動 3D 畫面。請確認瀏覽器支援 WebGL 2，並已開啟硬體加速。');
      return;
    }
    // Lets automated checks read the live simulation.
    if (import.meta.env.DEV) (window as unknown as { __tfs?: Game }).__tfs = g;
    setGame(g);
    return () => {
      setGame(null);
      g.destroy();
    };
  }, [settings]);

  return (
    <div className="flight">
      <div ref={globe} className="layer" />
      <div ref={overlay} className="layer interactive" />
      {game && <Overlay game={game} onExit={onExit} />}
      {error && (
        <div className="dialog" role="alert">
          <h2>啟動失敗</h2>
          <p>{error}</p>
          <button onClick={onExit}>回到主選單</button>
        </div>
      )}
      <div ref={credits} className="credits" />
    </div>
  );
}
