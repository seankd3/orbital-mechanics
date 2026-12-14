import { afterEach, expect, it, vi } from 'vitest';
import { Input } from './input';

afterEach(() => vi.unstubAllGlobals());

it.each(['blur', 'visibilitychange'])('drops held and queued input on %s until a fresh key press', (event) => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  const input = new Input(() => {});
  const down = (code: string, repeat = false) =>
    window.dispatchEvent(Object.assign(new Event('keydown'), { code, repeat }));
  down('KeyZ');
  down('ShiftLeft');
  (event === 'blur' ? window : document).dispatchEvent(new Event(event));
  down('ShiftLeft', true);
  down('KeyZ', true);
  expect(input.manual).toBe(false);
  expect(input.drain()).toEqual([]);
  down('KeyZ');
  down('KeyZ', true);
  expect(input.drain()).toEqual(['throttle-full']);
});
