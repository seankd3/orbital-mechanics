import { afterEach, expect, it, vi } from 'vitest';
import { Campaign } from './campaign';
import { CHAPTERS } from './chapters';
import { launchSnapshot } from './nominal';

afterEach(() => vi.unstubAllGlobals());

it('keeps valid scores when a partial save would break the chapter menu or Continue', () => {
  const start = launchSnapshot();
  start.csm.fuels = [];
  const save = { stars: [3, -2, 9, null], unlocked: 2, resume: { chapter: 1, start } };
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(save) });
  const campaign = new Campaign();
  expect(campaign.data.stars).toHaveLength(CHAPTERS.length);
  expect(campaign.totalStars).toBe(3);
  expect(campaign.data.unlocked).toBe(2);
  expect(campaign.data.resume).toBeNull();
});

it('persists the best score and next chapter together, including after a replay', () => {
  let raw = '';
  vi.stubGlobal('localStorage', { getItem: () => raw, setItem: (_: string, data: string) => (raw = data) });
  const start = launchSnapshot();
  const campaign = new Campaign();
  campaign.record(0, 3, start);
  campaign.record(0, 1, start);
  const saved = new Campaign();
  expect(saved.totalStars).toBe(3);
  expect(saved.data.resume).toEqual({ chapter: 1, start });
});
