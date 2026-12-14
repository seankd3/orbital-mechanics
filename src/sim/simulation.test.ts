import { describe, expect, it } from 'vitest';
import { CHAPTERS } from '../game/chapters';
import { NominalFlight } from '../game/nominal';
import { Orbit } from './orbit';
import { Simulation } from './simulation';

const nominal = new NominalFlight();

describe('the partner craft', () => {
  it('stays on its own conic through the active craft touching down mid-step', () => {
    const sim = new Simulation();
    sim.restore(nominal.start(CHAPTERS.findIndex((c) => c.id === 'descent')));
    expect(sim.activeId).toBe('lm');
    sim.ship.velocity.multiplyScalar(0.97); // perilune now below the surface
    sim.perturbed();
    const csm = Orbit.fromState(sim.csm.position, sim.csm.velocity, sim.primary.mu, sim.met);
    sim.warp = 100;
    for (let i = 0; i < 10_000 && !sim.outcome; i++) sim.step(1);
    expect(sim.outcome?.kind).toBe('lost'); // 30 m/s into the Moon
    expect(sim.csm.position.distanceTo(csm.stateAt(sim.met))).toBeLessThan(1);
  });
});

describe('powered steps', () => {
  it('limits the very first RCS pulse under high warp', () => {
    const sim = new Simulation();
    sim.restore(nominal.start(0));
    const start = sim.met;
    sim.warp = 100_000;
    sim.translation = { x: 0, y: 0, z: 1 };
    sim.step(0.05);
    expect(sim.met - start).toBeCloseTo(0.5);
  });

  it('cannot deliver more impulse than remains in either tank', () => {
    const sim = new Simulation();
    sim.restore(nominal.start(0));
    const ship = sim.ship;
    ship.fuels[0] = ship.rcsFuel = 0.001;
    const available = ship.deltaV;
    const coast = sim.orbit;
    ship.throttle = 1;
    sim.translation = { x: 1, y: 0, z: 0 };
    sim.step(0.05);
    expect(ship.fuel + ship.rcsFuel).toBe(0);
    expect(ship.burnDv.length()).toBeCloseTo(available, 8);
    expect(ship.position.distanceTo(coast.stateAt(sim.met))).toBeLessThan(1e-5);
  });
});
