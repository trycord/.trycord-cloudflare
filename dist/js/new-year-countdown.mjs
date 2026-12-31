import { watchCountdown } from './new-year-clock.mjs';

const banner = document.querySelector('[data-new-year-countdown]');
if (banner) {
  const title = banner.querySelector('[data-new-year-title]');
  const caption = banner.querySelector('[data-new-year-caption]');
  const clock = banner.querySelector('[data-new-year-clock]');
  const parts = ['hours','minutes','seconds'].map(key => banner.querySelector('[data-new-year-' + key + ']'));
  if (title && caption && clock && parts.every(Boolean)) {
    watchCountdown(state => {
      banner.hidden = state.phase === 'hidden';
      if (banner.hidden) return;
      banner.dataset.phase = state.phase;
      const celebrate = state.phase === 'celebrate';
      title.textContent = celebrate ? 'Happy New Year!' : 'Counting down to 2027';
      caption.textContent = celebrate ? 'Here’s to another year of community.' : 'Midnight in Bucharest · UTC+2';
      clock.hidden = celebrate;
      [state.hours,state.minutes,state.seconds].forEach((value,i) => { parts[i].textContent = value; });
    });
  }
}
