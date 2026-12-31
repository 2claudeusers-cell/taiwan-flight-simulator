import type { AircraftConfig } from '../../game/aircraft/config';
import type { FlightData } from '../../game/physics/FlightModel';

export const PFD_WIDTH = 380;
export const PFD_HEIGHT = 280;

const FONT = 'Bahnschrift, "Segoe UI", sans-serif';
const WHITE = '#f1f5f6';
const AMBER = '#ffb52e';
const RED = '#ff4b3e';
const CX = 190, CY = 118, HALF_W = 92, HALF_H = 98;
const PX_PER_DEG = 4.6;

function tape(
  ctx: CanvasRenderingContext2D, x: number, w: number, value: number, step: number, label: number, pxPerUnit: number,
  align: 'left' | 'right', text: string, bands: [number, number, string][] = [],
) {
  const top = CY - HALF_H, h = HALF_H * 2;
  ctx.save();
  ctx.fillStyle = 'rgba(8,14,18,0.62)';
  ctx.fillRect(x, top, w, h);
  ctx.beginPath();
  ctx.rect(x, top, w, h);
  ctx.clip();
  const edge = align === 'right' ? x + w : x;
  const dir = align === 'right' ? -1 : 1;
  for (const [lo, hi, colour] of bands) {
    ctx.fillStyle = colour;
    const y1 = CY - (hi - value) * pxPerUnit, y0 = CY - (lo - value) * pxPerUnit;
    ctx.fillRect(edge - (align === 'right' ? 4 : 0), y1, 4, y0 - y1);
  }
  ctx.strokeStyle = ctx.fillStyle = WHITE;
  ctx.lineWidth = 1;
  ctx.font = `13px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = align;
  const range = HALF_H / pxPerUnit;
  for (let v = Math.ceil((value - range) / step) * step; v <= value + range; v += step) {
    const y = CY - (v - value) * pxPerUnit;
    const major = Math.round(v / step) % Math.round(label / step) === 0;
    ctx.beginPath();
    ctx.moveTo(edge + dir * 5, y);
    ctx.lineTo(edge + dir * (major ? 13 : 9), y);
    ctx.stroke();
    if (major && (v >= 0 || align === 'left')) ctx.fillText(String(v), edge + dir * 17, y);
  }
  ctx.fillStyle = '#05090c';
  ctx.strokeStyle = WHITE;
  ctx.fillRect(x + 1, CY - 14, w - 2, 28);
  ctx.strokeRect(x + 1, CY - 14, w - 2, 28);
  ctx.fillStyle = WHITE;
  ctx.font = `600 19px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText(text, x + w / 2, CY + 1);
  ctx.restore();
}

/** Primary flight display. Every value comes from the shared FlightData. */
export function drawPfd(ctx: CanvasRenderingContext2D, d: FlightData, cfg: AircraftConfig) {
  ctx.clearRect(0, 0, PFD_WIDTH, PFD_HEIGHT);

  // Attitude.
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(CX - HALF_W, CY - HALF_H, HALF_W * 2, HALF_H * 2, 10);
  ctx.clip();
  ctx.translate(CX, CY);
  ctx.rotate((-d.rollDeg * Math.PI) / 180);
  const horizon = d.pitchDeg * PX_PER_DEG;
  ctx.fillStyle = '#2173b8';
  ctx.fillRect(-250, horizon - 700, 500, 700);
  ctx.fillStyle = '#7a5230';
  ctx.fillRect(-250, horizon, 500, 700);
  ctx.strokeStyle = ctx.fillStyle = WHITE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-250, horizon);
  ctx.lineTo(250, horizon);
  ctx.stroke();
  ctx.font = `11px ${FONT}`;
  ctx.textBaseline = 'middle';
  for (let p = -80; p <= 80; p += 5) {
    const y = horizon - p * PX_PER_DEG;
    if (p === 0 || Math.abs(y) > 62) continue;
    const w = p % 10 === 0 ? 27 : 13;
    ctx.beginPath();
    ctx.moveTo(-w, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    if (p % 10 === 0) {
      ctx.textAlign = 'right';
      ctx.fillText(String(Math.abs(p)), -w - 4, y);
      ctx.textAlign = 'left';
      ctx.fillText(String(Math.abs(p)), w + 4, y);
    }
  }
  // Bank pointer turns with the horizon; the scale stays fixed.
  ctx.beginPath();
  ctx.moveTo(0, -80);
  ctx.lineTo(-6, -70);
  ctx.lineTo(6, -70);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(CX, CY);
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 1.5;
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const r = (a * Math.PI) / 180;
    const len = a % 30 === 0 ? 11 : 6;
    ctx.beginPath();
    ctx.moveTo(Math.sin(r) * 82, -Math.cos(r) * 82);
    ctx.lineTo(Math.sin(r) * (82 + len), -Math.cos(r) * (82 + len));
    ctx.stroke();
  }
  ctx.strokeStyle = '#05090c';
  ctx.lineWidth = 7;
  const wings = () => {
    ctx.beginPath();
    ctx.moveTo(-58, 0);
    ctx.lineTo(-24, 0);
    ctx.lineTo(-24, 9);
    ctx.moveTo(58, 0);
    ctx.lineTo(24, 0);
    ctx.lineTo(24, 9);
    ctx.stroke();
  };
  wings();
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 3.5;
  wings();
  ctx.fillStyle = AMBER;
  ctx.fillRect(-3, -3, 6, 6);
  // Slip indicator.
  const slip = d.onGround ? 0 : Math.max(-15, Math.min(15, d.betaDeg));
  ctx.fillStyle = Math.abs(slip) > 5 ? AMBER : WHITE;
  ctx.fillRect(-9 - slip * 3, 84, 18, 6);
  ctx.restore();

  const s = cfg.speeds;
  const jet = cfg.engine.kind === 'jet';
  tape(ctx, 8, 78, d.iasKt, jet ? 10 : 5, jet ? 20 : 10, jet ? 1.6 : 2.6, 'right', d.iasKt.toFixed(0), [
    [0, s.approach * 0.8, RED], [s.approach * 0.8, s.approach, AMBER], [s.never, s.never + 400, RED],
  ]);
  tape(ctx, 294, 78, d.altitudeFt, 100, 200, 0.16, 'left', d.altitudeFt.toFixed(0));

  // Vertical speed beside the altitude tape.
  const vs = Math.max(-1, Math.min(1, d.verticalSpeedFpm / (jet ? 4000 : 1500)));
  ctx.fillStyle = '#58d68d';
  ctx.fillRect(374, CY - Math.max(0, vs) * HALF_H, 4, Math.abs(vs) * HALF_H);

  // Heading strip.
  ctx.save();
  ctx.fillStyle = 'rgba(8,14,18,0.62)';
  ctx.fillRect(CX - HALF_W, 226, HALF_W * 2, 40);
  ctx.beginPath();
  ctx.rect(CX - HALF_W, 226, HALF_W * 2, 40);
  ctx.clip();
  ctx.fillStyle = ctx.strokeStyle = WHITE;
  ctx.lineWidth = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `13px ${FONT}`;
  for (let h = Math.ceil((d.headingDeg - 32) / 5) * 5; h <= d.headingDeg + 32; h += 5) {
    const x = CX + (h - d.headingDeg) * 3;
    ctx.beginPath();
    ctx.moveTo(x, 226);
    ctx.lineTo(x, h % 10 === 0 ? 235 : 231);
    ctx.stroke();
    if (h % 30 === 0) {
      const n = ((h % 360) + 360) % 360;
      ctx.fillText(({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[n] ?? String(n / 10), x, 245);
    }
  }
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(CX, 226);
  ctx.lineTo(CX - 6, 218);
  ctx.lineTo(CX + 6, 218);
  ctx.fill();
  ctx.restore();

  ctx.font = `12px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(8,14,18,0.62)';
  ctx.fillRect(8, 226, 78, 40);
  ctx.fillRect(294, 226, 78, 40);
  ctx.fillStyle = WHITE;
  ctx.textAlign = 'center';
  ctx.fillText(`GS ${d.groundSpeedKt.toFixed(0)}`, 47, 238);
  ctx.fillText(jet ? `M ${d.mach.toFixed(2)}` : `TAS ${d.tasKt.toFixed(0)}`, 47, 255);
  ctx.fillText(`${d.verticalSpeedFpm >= 0 ? '+' : '−'}${Math.abs(Math.round(d.verticalSpeedFpm / 10) * 10)}`, 333, 238);
  ctx.fillText(d.aglFt < 2500 ? `RA ${d.aglFt.toFixed(0)}` : 'FT/MIN', 333, 255);
}
