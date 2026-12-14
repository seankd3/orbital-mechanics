import type { Snapshot } from '../sim/simulation';
import { VEHICLES, type VehicleId } from '../sim/vehicles';
import { CHAPTERS } from './chapters';

const KEY = 'orbital.apollo11.v4';

interface SaveData {
  /** Best stars per chapter. */
  stars: number[];
  /** Highest chapter index the pilot may fly. */
  unlocked: number;
  /** The pilot's own flight: which chapter comes next and from what state. */
  resume: { chapter: number; start: Snapshot } | null;
}

// A damaged checkpoint must not take the chapter list or earned stars with it.
function validStart(s: Snapshot): boolean {
  const vector = (v: number[], n = 3) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
  const craft = (id: VehicleId) => {
    const c = s[id];
    const stages = VEHICLES[id].stages;
    return c && vector(c.pos) && c.pos.some(Boolean) && vector(c.vel) && vector(c.quat, 4)
      && vector(c.fuels, stages.length) && Number.isInteger(c.stagesDropped) && !!stages[c.stagesDropped]
      && Number.isFinite(c.rcsFuel) && Number.isFinite(c.attachedMass)
      && (c.landedSite === null || vector(c.landedSite));
  };
  return !!s && Number.isFinite(s.met) && (s.primary === 'EARTH' || s.primary === 'MOON')
    && (s.activeId === 'csm' || s.activeId === 'lm') && craft('csm') && craft('lm')
    && typeof s.docked === 'boolean' && typeof s.lmAlive === 'boolean' && s.chutes === 'none'
    && (!s.terrain || (vector(s.terrain.center) && Number.isFinite(s.terrain.seed)));
}

/** Campaign progress, kept in this browser only. */
export class Campaign {
  data: SaveData = { stars: CHAPTERS.map(() => 0), unlocked: 0, resume: null };

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const { stars, unlocked, resume }: SaveData = JSON.parse(raw);
      this.data.stars = CHAPTERS.map((_, i) => {
        const n = stars?.[i];
        return Number.isInteger(n) && n >= 0 && n <= 3 ? n : 0;
      });
      if (Number.isInteger(unlocked)) this.data.unlocked = Math.max(0, Math.min(unlocked, CHAPTERS.length - 1));
      if (resume && Number.isInteger(resume.chapter) && resume.chapter >= 0 && resume.chapter <= this.data.unlocked
        && validStart(resume.start) && (CHAPTERS[resume.chapter].id !== 'ascent' || resume.start.lm.landedSite)) {
        this.data.resume = resume;
      }
    } catch {
      /* private mode or corrupt save: start fresh */
    }
  }

  get totalStars(): number {
    return this.data.stars.reduce((a, b) => a + b, 0);
  }

  /** A chapter was completed with `stars`; the next one opens. */
  record(chapter: number, stars: number, next: Snapshot | null): void {
    this.data.stars[chapter] = Math.max(this.data.stars[chapter] ?? 0, stars);
    this.data.unlocked = Math.max(this.data.unlocked, Math.min(CHAPTERS.length - 1, chapter + 1));
    this.setResume(chapter + 1, next);
  }

  setResume(chapter: number, start: Snapshot | null): void {
    this.data.resume = start && chapter < CHAPTERS.length ? { chapter, start } : null;
    this.save();
  }

  private save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* storage unavailable: progress lasts this session */
    }
  }
}
