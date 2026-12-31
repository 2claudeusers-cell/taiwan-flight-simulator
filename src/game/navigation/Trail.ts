import { localOffset } from '../airport/airports';

const LIMIT = 3000;

/** The path flown so far, thinned out as it grows so that long flights stay cheap to draw. */
export class Trail {
  /** Latitude, longitude pairs in radians. */
  readonly points: number[] = [];
  private spacing = 40;

  clear() {
    this.points.length = 0;
    this.spacing = 40;
  }

  add(lat: number, lon: number) {
    const { points: p } = this;
    if (p.length) {
      const [e, n] = localOffset(p[p.length - 2], p[p.length - 1], lat, lon);
      if (Math.hypot(e, n) < this.spacing) return;
    }
    p.push(lat, lon);
    if (p.length <= LIMIT * 2) return;
    // Keep every second point.
    let kept = 0;
    for (let i = 0; i < p.length; i += 4) {
      p[kept++] = p[i];
      p[kept++] = p[i + 1];
    }
    p.length = kept;
    this.spacing *= 2;
  }
}
