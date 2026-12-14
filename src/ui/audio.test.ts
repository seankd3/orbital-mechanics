import { afterEach, expect, it, vi } from 'vitest';
import { Audio } from './audio';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps captions in order without audio and discards the old queue on restart', async () => {
  vi.useFakeTimers();
  const caption = { textContent: '' };
  vi.stubGlobal('document', { getElementById: () => caption });
  const audio = new Audio();
  audio.voice('go-for-loi', 'GO FOR LOI', 'info');
  audio.voice('other-side', 'OTHER SIDE', 'info');
  await vi.advanceTimersByTimeAsync(1000);
  expect(caption.textContent).toBe('GO FOR LOI');
  audio.reset();
  expect(caption.textContent).toBe('');
  audio.voice('go-for-tli', 'GO FOR TLI', 'info');
  await vi.advanceTimersByTimeAsync(2500);
  expect(caption.textContent).toBe('GO FOR TLI');
  await vi.runAllTimersAsync();
  expect(caption.textContent).toBe('');
});
