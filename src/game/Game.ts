import { FlightSound } from '../audio/FlightSound';
import { QUALITY } from '../config/settings';
import type { FlightSettings } from '../config/settings';
import { World } from '../geospatial/cesium/World';
import { AircraftLayer } from '../rendering/AircraftLayer';
import { FramePacer } from '../rendering/FramePacer';
import { AIRCRAFT } from './aircraft/config';
import type { AircraftConfig, AircraftId } from './aircraft/config';
import { createStrait200 } from './aircraft/models/strait200';
import { createSwallow } from './aircraft/models/swallow';
import type { Cockpit } from './aircraft/cockpit/types';
import type { AircraftModel } from './aircraft/models/types';
import { AIRPORTS, gradeTerrain, layoutPosition, offsetPosition, takeoffPosition } from './airport/airports';
import type { AirportId } from './airport/airports';
import { hitsBuilding } from './airport/obstacles';
import { rampStart, routeProgress, taxiRoute, taxiwayAt, toLayout } from './airport/taxi';
import { CAMERA_LABEL, CameraRig } from './camera/CameraRig';
import type { CameraSubject } from './camera/CameraRig';
import { Controls } from './controls/Controls';
import type { Command } from './controls/Controls';
import { recordScore } from './missions/best';
import { MissionRun } from './missions/MissionRun';
import type { MissionResult } from './missions/MissionRun';
import { endOf, flightFor, gateHeading, missionById } from './missions/missions';
import { missionSpawn } from './missions/spawn';
import { navigate, navigateTo } from './navigation/navigation';
import type { NavInfo } from './navigation/navigation';
import { Trail } from './navigation/Trail';
import { FlightModel } from './physics/FlightModel';
import type { FlightData } from './physics/FlightModel';
import { WEATHER, extinction, gustiness, inDeck, sunlight } from './weather/weather';
import type { Weather } from './weather/weather';
import { DEG, MS_TO_KT, clamp, eulerFromQuat, smoothstep } from './physics/math';

export type Phase = 'loading' | 'flying' | 'paused' | 'crashed' | 'finished';

export interface GameStatus {
  phase: Phase;
  progress: string;
  assist: boolean;
  camera: string;
  /** True in the cockpit, where the instruments replace the screen overlay. */
  inside: boolean;
  help: boolean;
  map: boolean;
  sound: boolean;
  offline: boolean;
  /** Outcome of the mission once it is decided. */
  result: MissionResult | null;
  record: boolean;
}

const MODELS: Record<AircraftId, () => AircraftModel> = { swallow: createSwallow, strait200: createStrait200 };
const LOAD_TIMEOUT = 20;

export class Game {
  readonly world: World;
  readonly layer: AircraftLayer;
  private readonly sound = new FlightSound();
  readonly pacer = new FramePacer(1, 1);
  flight!: FlightModel;
  /** Latest flight data; replaced once per rendered frame. */
  data!: FlightData;
  cfg!: AircraftConfig;
  weather!: Weather;
  /** Current mission attempt; null in free flight. */
  run: MissionRun | null = null;
  /** Path flown since the start, for the map. */
  readonly trail = new Trail();
  /** Called after each frame; the HUD draws from here. */
  onFrame: ((game: Game) => void) | null = null;

  status: GameStatus = { phase: 'loading', progress: '', assist: true, camera: CAMERA_LABEL.chase, inside: false, help: false, map: false, sound: true, offline: false, result: null, record: false };
  private readonly listeners = new Set<() => void>();
  private settings!: FlightSettings;
  private model!: AircraftModel;
  private cockpit!: Cockpit;
  private camera!: CameraRig;
  private controls: Controls | null = null;
  private raf = 0;
  private last = 0;
  private clock = 0;
  private loadStarted = 0;
  private groundReady = false;
  /** Flight clock when scenery ahead was last asked for. */
  private looked = 0;
  private primed = { lat: 9, lon: 9 };
  /** Taxi route to the chosen runway; empty when there is none. */
  private route: number[] = [];
  private readonly abort = new AbortController();

  constructor(globe: HTMLElement, overlay: HTMLElement, credits: HTMLElement) {
    this.world = new World(globe, credits);
    this.layer = new AircraftLayer(overlay);
    this.bindPointer(overlay);
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getStatus = () => this.status;

  private setStatus(patch: Partial<GameStatus>) {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  start(chosen: FlightSettings) {
    const settings = flightFor(chosen);
    this.settings = settings;
    this.cfg = AIRCRAFT[settings.aircraft];
    const quality = QUALITY[settings.quality];
    this.world.applyQuality(quality);
    this.weather = WEATHER[settings.weather] ?? WEATHER.few;
    this.world.setWeather(this.weather, settings.windFromDeg * DEG, settings.windKt / MS_TO_KT);
    this.pacer.setRange(quality.minScale, Math.min(quality.maxScale, Math.max(1, window.devicePixelRatio)));
    this.layer.setShadowMap(quality.shadowMap);
    this.applyResolution();
    this.sound.setVolume(this.status.sound ? settings.volume : 0);

    this.model = MODELS[settings.aircraft]();
    this.cockpit = this.model.createCockpit();
    this.model.root.add(this.cockpit.root);
    this.layer.setModel(this.model, this.cfg.aero.b);
    const { city } = this.world;
    this.flight = new FlightModel(
      this.cfg, this.world.terrain.heightAt, (lat, lon, alt) => hitsBuilding(lat, lon, alt) || city.hits(lat, lon, alt),
    );
    this.camera = new CameraRig(this.cfg.camera, this.cockpit.eye);
    this.controls?.destroy();
    this.controls = new Controls(this.flight.input, this.cfg, this.command, () => this.flight.onGround);
    this.respawn();
    if (!this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    }
  }

  /** Puts the aircraft at its start position and waits for the scenery there. */
  private respawn() {
    const s = this.settings;
    const { flight, cfg } = this;
    const runway = AIRPORTS[s.airport].runways[s.runway];
    const ramp = s.start === 'ramp' ? rampStart(s.airport) : null;
    const start = ramp ? { ...ramp, elevation: gradeTerrain(ramp.lat, ramp.lon, 0) } : takeoffPosition(runway, s.end);
    this.route = ramp ? taxiRoute(s.airport, ramp.lat, ramp.lon, s.runway, s.end) : [];
    this.world.setRoute(s.airport, this.route);
    flight.wind = { from: s.windFromDeg * DEG, speed: s.windKt / MS_TO_KT, turbulence: 0 };
    flight.grip = this.weather.grip;
    const airborne = s.start === 'air';
    Object.assign(flight.input, {
      pitch: 0, roll: 0, yaw: 0, brake: 0, spoilers: false,
      throttle: airborne ? 0.6 : 0,
      flapDetent: airborne ? 0 : cfg.flaps.takeoffDetent,
      gearDown: !airborne || !cfg.gear.retractable,
    });
    flight.fuel = cfg.startFuel;
    if (airborne) {
      const p = offsetPosition(start.lat, start.lon, Math.sin(start.heading) * -3000, Math.cos(start.heading) * -3000);
      flight.spawn({ ...p, alt: start.elevation + 900, heading: start.heading, speed: (cfg.speeds.cruise * 0.9) / MS_TO_KT });
    } else {
      flight.spawn({ ...start, alt: start.elevation + FlightModel.restHeight(cfg), speed: 0 });
    }
    const mission = missionById(s.mission);
    this.run = mission && new MissionRun(mission);
    if (mission) missionSpawn(flight, mission);
    this.world.gates.set(mission ? mission.gates.map((g, i) => ({ ...g, heading: gateHeading(mission, i) })) : []);
    this.data = flight.data();
    this.controls!.reset();
    this.trail.clear();
    this.sound.reset();
    this.camera.reset(start.heading);
    this.world.setTime(s.hour);
    this.groundReady = false;
    this.world.loading = true;
    this.primed = { lat: flight.lat, lon: flight.lon };
    void this.world.terrain.prime(flight.lat, flight.lon).then(() => (this.groundReady = true));
    this.loadStarted = performance.now();
    this.controls!.enabled = false;
    this.applyView();
    this.setStatus({ phase: 'loading', progress: '載入臺灣地形與影像', assist: flight.assistEnabled, result: null, record: false });
  }

  /** Follows the mission; ends the flight when it is decided. */
  private updateMission(run: MissionRun, dt: number) {
    const { gate } = run;
    run.update(this.data, dt);
    if (run.gate !== gate) this.world.gates.setCurrent(run.gate);
    const { result } = run;
    if (!result) return;
    this.controls!.enabled = false;
    this.setStatus({
      phase: this.flight.crashed ? 'crashed' : 'finished', result,
      record: result.success && recordScore(run.mission.id, result.score),
    });
  }

  private applyView() {
    const { mode } = this.camera;
    const inside = mode === 'cockpit';
    this.cockpit.root.visible = inside;
    this.layer.setInside(inside);
    this.setStatus({ camera: CAMERA_LABEL[mode], inside });
  }

  private readonly command = (c: Command) => {
    const { phase } = this.status;
    if (phase === 'loading') return;
    if (c === 'pause') {
      if (phase === 'flying') this.pause();
      else if (phase === 'paused') this.resume();
    }
    if (c === 'restart') this.restart();
    if (c === 'help') this.setStatus({ help: !this.status.help });
    if (c === 'map') this.toggleMap();
    if (c === 'sound') this.toggleSound();
    if (c === 'camera') {
      this.camera.next(this.subject());
      this.applyView();
    }
    if (c === 'assist') {
      this.flight.assistEnabled = !this.flight.assistEnabled;
      this.setStatus({ assist: this.flight.assistEnabled });
    }
  };

  toggleMap() {
    this.setStatus({ map: !this.status.map });
  }

  toggleSound() {
    const sound = !this.status.sound;
    this.sound.setVolume(sound ? this.settings.volume : 0);
    this.setStatus({ sound });
  }

  /** Changes where the instruments and the map lead; missions have their own route. */
  setDestination(destination: AirportId) {
    this.settings = { ...this.settings, destination };
  }

  /** Guidance shown by the instruments and the map. */
  nav(): NavInfo {
    const { data: d, run } = this;
    return run
      ? navigateTo(d.lat, d.lon, d.groundSpeedKt, run.guidance(d), run.mission.land.airport)
      : navigate(d.lat, d.lon, d.groundSpeedKt, this.settings.destination);
  }

  /** Points still to fly to, in order. */
  routeAhead(): { lat: number; lon: number }[] {
    const { run } = this;
    return run ? [...run.mission.gates.slice(run.gate), endOf(run.mission.land)] : [this.nav()];
  }

  /** Taxi route to the runway; empty when there is none. */
  taxiPath(): { lat: number; lon: number }[] {
    const path = [];
    for (let i = 0; i < this.route.length; i += 2) path.push(layoutPosition(this.settings.airport, this.route[i], this.route[i + 1]));
    return path;
  }

  pause() {
    this.controls!.enabled = false;
    this.setStatus({ phase: 'paused' });
  }

  resume() {
    this.controls!.enabled = true;
    this.setStatus({ phase: 'flying' });
  }

  restart() {
    this.respawn();
  }

  private applyResolution() {
    this.world.setResolution(this.pacer.scale);
    // Aircraft and instruments are cheap next to the scenery, so they keep the screen's own
    // resolution unless the computer is clearly short of time.
    const screen = Math.min(window.devicePixelRatio, 2);
    this.layer.setResolution(this.pacer.scale >= 0.85 ? Math.max(this.pacer.scale, screen) : this.pacer.scale);
  }

  /** Taxi guidance for the HUD, or null when not taxiing. */
  taxiHint(): string | null {
    if (!this.route.length || !this.data.onGround) return null;
    const { airport, runway, end } = this.settings;
    const [x, y] = toLayout(airport, this.data.lat, this.data.lon);
    const { left, off } = routeProgress(this.route, x, y);
    if (left < 40) return null;
    const way = taxiwayAt(airport, x, y);
    const name = AIRPORTS[airport].runways[runway].ends[end].name;
    const distance = left < 1000 ? `${Math.round(left / 10) * 10} 公尺` : `${(left / 1000).toFixed(1)} 公里`;
    const action = off > 25 ? '已偏離路線，請回到綠燈' : `沿綠燈滑行到跑道 ${name}，還有 ${distance}`;
    return `${way ? `滑行道 ${way} · ` : ''}${action}${this.data.groundSpeedKt > 25 ? ' · 請減速' : ''}`;
  }

  private subject(): CameraSubject {
    const { flight } = this;
    const pose = flight.renderPose();
    const e = eulerFromQuat(pose.q);
    return {
      yaw: e.yaw,
      pitch: e.pitch,
      attitude: pose.q,
      velocity: flight.velocityNed,
      groundBelow: (east, north) => {
        const p = offsetPosition(pose.lat, pose.lon, east, north);
        return this.world.terrain.heightAt(p.lat, p.lon) - pose.alt;
      },
    };
  }

  private readonly frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    // Never wait longer than a tenth of a second, whatever the driver reports.
    if (this.layer.busy && now - this.last < 100) return;
    const dt = clamp((now - this.last) / 1000, 0, 0.1);
    if (this.status.phase === 'flying' && this.pacer.frame((now - this.last) / 1000)) this.applyResolution();
    this.last = now;
    this.tick(dt);
  };

  /** One frame: input, physics, camera, globe, aircraft, HUD. */
  tick(dt: number) {
    const { flight, world, layer } = this;
    this.controls!.poll();
    const flying = this.status.phase === 'flying';
    if (flying) {
      this.controls!.update(dt);
      flight.wind.turbulence = gustiness(this.weather, flight.alt, this.settings.windKt);
      flight.update(dt);
      this.clock += dt;
      if (Math.hypot(flight.lat - this.primed.lat, flight.lon - this.primed.lon) > 0.0004) {
        this.primed = { lat: flight.lat, lon: flight.lon };
        void world.terrain.prime(flight.lat, flight.lon);
      }
      if (this.clock > this.looked + 1 || this.clock < this.looked) {
        this.looked = this.clock;
        const [north, east] = flight.velocityNed;
        world.lookAhead(flight.lat, flight.lon, north, east, this.data.aglFt * 0.3048);
      }
      // Once airborne the taxi route has done its job.
      if (this.route.length && !flight.onGround && this.data.aglFt > 50) {
        this.route = [];
        world.setRoute(this.settings.airport, this.route);
      }
      if (flight.crashed) {
        this.controls!.enabled = false;
        this.setStatus({ phase: 'crashed' });
      }
    }
    this.data = flight.data();
    if (flying) this.trail.add(flight.lat, flight.lon);
    if (flying && this.run) this.updateMission(this.run, dt);

    this.sound.update(this.data, this.cfg, this.status.inside, this.status.phase === 'flying', dt);

    const moving = flying ? dt : 0;
    const place = flight.renderPose();
    const pose = this.camera.update(this.subject(), this.status.phase === 'crashed' ? dt : moving || 0.0001);
    world.update(place.lat, place.lon, place.alt, moving);
    world.setCamera(pose.offset, pose.direction, pose.up, pose.fov, 1);
    world.render();

    this.model.animate(this.data, flight.surfaces, moving, this.clock);
    if (this.cockpit.root.visible) {
      const { data } = this;
      this.cockpit.update({
        data, surfaces: flight.surfaces, dt, ground: world.terrain.mapHeightAt,
        nav: this.nav(),
        night: 1 - smoothstep(-0.1, 0.12, world.sun[2]),
      });
    }
    layer.setAttitude(place.q);
    layer.camera.fov = pose.fov / DEG;
    layer.camera.position.set(pose.offset[0], pose.offset[2], -pose.offset[1]);
    layer.camera.up.set(pose.up[0], pose.up[2], -pose.up[1]);
    layer.camera.lookAt(
      pose.offset[0] + pose.direction[0], pose.offset[2] + pose.direction[2], -pose.offset[1] - pose.direction[1],
    );
    layer.setSun(world.sun, place.alt - world.terrain.heightAt(place.lat, place.lon), sunlight(this.weather, place.alt));
    const { hazeColour } = world.atmosphere;
    // Inside a cloud deck only about 200 m are visible.
    layer.setHaze(hazeColour, extinction(this.weather, place.alt) + 0.012 * inDeck(this.weather, place.alt));
    const [vn, ve, vd] = flight.velocityNed;
    const { from, speed } = flight.wind;
    const belowCloud = 1 - smoothstep(this.weather.base, this.weather.base + 300, place.alt);
    layer.rain.update(
      this.weather.rain * belowCloud, [-Math.sin(from) * speed - ve, vd, Math.cos(from) * speed + vn], hazeColour, layer.camera, moving,
    );
    layer.resize();
    layer.render();

    if (this.status.phase === 'loading') this.checkLoaded();
    this.onFrame?.(this);
  }

  private checkLoaded() {
    const waited = (performance.now() - this.loadStarted) / 1000;
    const done = this.groundReady && waited > 1 && this.world.ready;
    if (!done && waited < LOAD_TIMEOUT) return;
    // Without scenery the flight still works, over graded runways and a plain globe.
    this.world.loading = false;
    this.controls!.enabled = true;
    this.pacer.settle();
    this.setStatus({ phase: 'flying', offline: this.world.terrain.failures > 0 && !this.groundReady });
  }

  private bindPointer(el: HTMLElement) {
    const { signal } = this.abort;
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.camera?.setDragging(true);
    }, { signal });
    el.addEventListener('pointermove', (e) => {
      if (e.buttons) this.camera?.drag(e.movementX, e.movementY);
    }, { signal });
    el.addEventListener('pointerup', () => this.camera?.setDragging(false), { signal });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.camera?.wheel(e.deltaY);
    }, { signal, passive: false });
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    this.controls?.destroy();
    this.sound.destroy();
    this.layer.destroy();
    this.world.destroy();
  }
}
