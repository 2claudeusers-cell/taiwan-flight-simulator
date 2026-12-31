import { Suspense, lazy, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_SETTINGS } from './config/settings';
import type { FlightSettings } from './config/settings';
import { MainMenu } from './ui/menus/MainMenu';
import './ui/styles.css';

// Cesium is large; load it only when a flight starts.
const FlightView = lazy(() => import('./app/FlightView').then((m) => ({ default: m.FlightView })));

const STORAGE_KEY = 'tfs-settings';

function loadSettings(): FlightSettings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function App() {
  const [settings, setSettings] = useState(loadSettings);
  const [flying, setFlying] = useState(false);
  if (!flying) {
    return (
      <MainMenu
        settings={settings}
        onChange={setSettings}
        onStart={() => {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
          setFlying(true);
        }}
      />
    );
  }
  return (
    <Suspense fallback={<div className="flight"><div className="loading"><div className="loading-bar"><i /></div><p>載入模擬器</p></div></div>}>
      <FlightView settings={settings} onExit={() => setFlying(false)} />
    </Suspense>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
