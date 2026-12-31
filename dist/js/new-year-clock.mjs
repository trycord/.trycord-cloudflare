// One Trycord-wide celebration, on the same Bucharest calendar as Winter Frost.
export const START = Date.parse('2026-12-31T00:00:00+02:00');
export const MIDNIGHT = Date.parse('2027-01-01T00:00:00+02:00');
export const END = Date.parse('2027-01-02T00:00:00+02:00');

export function countdownAt(now = Date.now()) {
  if (now < START || now >= END) return { phase: 'hidden', hours: '00', minutes: '00', seconds: '00' };
  const n = Math.max(0, Math.ceil((MIDNIGHT - now) / 1000));
  const pad = x => String(x).padStart(2, '0');
  return {
    phase: now >= MIDNIGHT ? 'celebrate' : 'countdown',
    hours: pad(Math.floor(n / 3600)),
    minutes: pad(Math.floor(n / 60) % 60),
    seconds: pad(n % 60)
  };
}

// Read the wall clock on every tick; no lost seconds after sleep or tab throttling.
export function watchCountdown(render) {
  let timer;
  function refresh() {
    clearTimeout(timer);
    const now = Date.now();
    render(countdownAt(now));
    if (now >= END) return;
    const delay = now < START ? START - now : now >= MIDNIGHT ? END - now : 1000 - now % 1000;
    timer = setTimeout(refresh, Math.min(delay, 2147483647));
  }
  refresh();
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pageshow', refresh);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('pageshow', refresh);
  };
}
