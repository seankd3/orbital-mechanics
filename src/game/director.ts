import type { Quaternion } from 'three';
import { MAX_POWERED_WARP } from '../constants';
import { magnitude, stateOf, type Maneuver } from '../sim/burn';
import { BurnGuide, pointQuaternion } from '../sim/executor';
import type { Simulation, Snapshot } from '../sim/simulation';
import type { Chapter, Ctx, Cue, Designation, Grade, Phase } from './chapter';

export type Status = 'flying' | 'complete' | 'failed';

/** An unlit burn this long past ignition is missed (s). */
export const IGNITION_GRACE = 120;

/**
 * Runs one chapter: walks its phases, owns the current burn solution,
 * flies it when the pilot hands over (B), and grades the result.
 */
export class Director {
  readonly ctx: Ctx;
  phaseIndex = 0;
  /** Current computer solution (burn phases). */
  maneuver: Maneuver | null = null;
  guide: BurnGuide | null = null;
  /** The computer's own solution for this burn and its ignition (Backspace restores it). */
  private solution: { maneuver: Maneuver; ignition: number } | null = null;
  /** The computer has the stick. */
  auto = false;
  status: Status = 'flying';
  failure: string | null = null;
  grade: Grade | null = null;

  constructor(
    readonly chapter: Chapter,
    readonly sim: Simulation,
    readonly start: Snapshot,
  ) {
    sim.restore(start);
    this.ctx = { sim, t0: sim.met, memo: {}, usedAuto: false, guide: null };
    chapter.begin?.(this.ctx);
    this.enter(0);
  }

  get phase(): Phase | null {
    return this.chapter.phases[this.phaseIndex] ?? null;
  }

  /** CAPCOM's current line. */
  get capcom(): string {
    if (this.status === 'failed') return this.failure ?? 'ABORT';
    return this.phase?.say(this.ctx) ?? '';
  }

  /** The guidance cue on the navball and HUD, if any. */
  get cue(): Cue | null {
    const p = this.phase;
    if (!p || this.status !== 'flying') return null;
    if (p.kind === 'pilot') return p.cue(this.ctx);
    if (p.kind === 'burn' && this.guide && this.guide.phase !== 'done') {
      return { dir: this.guide.cue(this.sim.ship), toGo: this.guide.remaining(this.sim.ship), label: p.name };
    }
    return null;
  }

  /** The next moment worth warping to (G), MET. */
  get nextEvent(): number | null {
    const p = this.phase;
    if (!p || this.status !== 'flying') return null;
    if (p.kind === 'coast') return p.until(this.ctx);
    if (p.kind === 'pilot') return p.next?.(this.ctx) ?? null;
    if (p.kind === 'burn' && this.guide && this.guide.litAt === null) return this.guide.ignition - 30;
    return null;
  }

  /** Attitude that points the engine along the cue (for F hold and AUTO). */
  holdTarget(): Quaternion | null {
    const dir = this.cue?.dir;
    return dir ? pointQuaternion(this.sim.ship, dir) : null;
  }

  toggleAuto(): void {
    this.auto = !this.auto;
    if (this.auto) this.ctx.usedAuto = true;
  }

  /** Redesignate the current phase's target (LPD), if it has one. */
  designate(how: Designation): string | null {
    const p = this.phase;
    return this.status === 'flying' && p?.kind === 'pilot' && p.designate ? p.designate(this.ctx, how) : null;
  }

  /** Accept a paused (under-)burn and move on. */
  accept(): void {
    if (this.guide?.phase === 'paused') this.guide.accept();
  }

  /** Re-solve the current burn around a new ignition center (map drag), or restore the computer's. */
  replan(tig?: number): boolean {
    const p = this.phase;
    if (p?.kind !== 'burn' || !this.guide || this.guide.litAt !== null) return false;
    if (tig === undefined && this.solution && this.solution.ignition > this.sim.met) {
      this.arm(this.solution.maneuver);
      return true;
    }
    const m = p.solve(this.ctx, tig);
    if (!m) return false;
    this.arm(m);
    return true;
  }

  /**
   * Commands for this frame, before the sim steps: the phase's assist (every
   * frame), then AUTO if engaged. dt = real s. Returns true if the phase
   * owns the throttle this frame.
   */
  preStep(dt: number, throttleInput = 0): boolean {
    if (this.status !== 'flying') return false;
    const p = this.phase;
    const sim = this.sim;
    // Warp can't carry the flight past the next event: stop on it, as G does.
    const next = this.nextEvent;
    if (sim.warpUntil === null && next !== null && next > sim.met && sim.met + sim.warp * dt >= next) sim.warpUntil = next;
    const owns = !this.auto && p?.kind === 'pilot' && !!p.assist?.(this.ctx, dt, throttleInput);
    if (!this.auto) return owns;
    if (p?.kind === 'burn' && this.guide) {
      // Never light the engine mid-warp: the step would be far too long.
      const step = sim.warp > MAX_POWERED_WARP ? 0 : dt * sim.warp;
      const cmd = this.guide.autopilot(sim.ship, sim.met, step);
      sim.hold = cmd.hold;
      sim.ship.throttle = step > 0 ? cmd.throttle : 0;
    } else if (p?.kind === 'pilot') {
      p.autopilot(this.ctx, dt);
    }
    return true;
  }

  /** Bookkeeping after the sim stepped: burns, phase changes, verdicts. */
  postStep(): void {
    if (this.status !== 'flying') return;
    const sim = this.sim;
    const p = this.phase;
    if (p?.kind === 'burn' && this.guide) {
      this.guide.update(sim.ship, sim.met);
      // A hand cutoff needs real time: drop warp for the last seconds of a burn.
      const accel = sim.ship.stage.thrust / sim.ship.mass;
      if (this.guide.phase === 'burning' && sim.warp > 1 && this.guide.remaining(sim.ship) < accel * 8) {
        sim.warp = 1;
        sim.emit('WARP OFF — CUTOFF COMING UP', 'warn');
      }
    }

    if (p?.kind === 'pilot') p.tick?.(this.ctx);
    const reason = sim.outcome?.kind === 'lost' ? sim.outcome.reason : this.missedIgnition() ?? this.chapter.failed?.(this.ctx) ?? null;
    if (reason) {
      this.status = 'failed';
      this.failure = reason;
      sim.ship.throttle = 0;
      return;
    }

    if (!p) return;
    const finished =
      (p.kind === 'burn' && (!this.guide || this.guide.phase === 'done')) ||
      (p.kind === 'coast' && sim.met >= p.until(this.ctx) - 1e-3) ||
      (p.kind === 'pilot' && p.done(this.ctx));
    if (!finished) return;
    if (p.kind === 'coast') p.arrive?.(this.ctx);
    if (p.kind === 'burn') this.endBurn();
    this.enter(this.phaseIndex + 1);
  }

  private missedIgnition(): string | null {
    const p = this.phase;
    const g = this.guide;
    if (p?.kind !== 'burn' || !g || g.litAt !== null || this.sim.met < g.ignition + IGNITION_GRACE) return null;
    return `MISSED THE ${p.name} BURN — NO IGNITION`;
  }

  private enter(i: number): void {
    this.phaseIndex = i;
    this.maneuver = null;
    this.guide = this.ctx.guide = null;
    this.solution = null;
    const p = this.phase;
    if (!p) {
      this.chapter.finish?.(this.ctx);
      this.status = 'complete';
      this.grade = this.chapter.grade(this.ctx);
      this.sim.ship.throttle = 0;
      this.sim.hold = null;
      this.auto = false;
      return;
    }
    p.enter?.(this.ctx);
    if (p.kind !== 'burn') return;
    const m = p.solve(this.ctx);
    if (!m) {
      this.status = 'failed';
      this.failure = `NO ${p.name} SOLUTION — CHECK YOUR TRAJECTORY`;
      return;
    }
    if (magnitude(m) < (p.waive ?? 0)) {
      this.sim.emit(`${p.name} NOT REQUIRED — TRAJECTORY NOMINAL`, 'good');
      this.enter(i + 1);
      return;
    }
    this.arm(m);
    this.solution = { maneuver: m, ignition: this.guide!.ignition };
  }

  private arm(m: Maneuver): void {
    // A replanned ignition invalidates the countdown G was flying to.
    if (this.sim.warpUntil !== null) {
      this.sim.warpUntil = null;
      this.sim.warp = 1;
    }
    this.maneuver = m;
    this.guide = this.ctx.guide = new BurnGuide(m, stateOf(this.sim.ship, this.sim.primary, this.sim.met), this.sim.ship);
  }

  private endBurn(): void {
    const sim = this.sim;
    sim.ship.throttle = 0;
    if (this.auto) sim.hold = null;
    const left = this.guide ? this.guide.toGo(sim.ship).length() : 0;
    sim.emit(`${this.phase!.name} CUTOFF — RESIDUAL ${left.toFixed(1)} M/S`, left < 1 ? 'good' : 'warn');
  }
}
