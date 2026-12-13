'use strict';

(function initLiveDemos() {
  const demos = [];
  let active;
  for (const card of document.querySelectorAll('[data-live-demo]')) {
    const video = card.querySelector('video');
    const play = card.querySelector('[data-demo-play]');
    const close = card.querySelector('[data-demo-close]');
    const status = card.querySelector('[data-demo-status]');
    const fallback = card.querySelector('[data-demo-fallback]');
    const source = card.dataset.videoSrc;
    if (!video || !play || !close || !status || !fallback || !source) continue;

    let generation = 0;
    const demo = {
      video,
      reset: function reset(restoreFocus) {
        generation += 1;
        video.pause();
        if (video.readyState) video.currentTime = 0;
        video.controls = false;
        play.hidden = false;
        close.hidden = true;
        status.textContent = '';
        card.removeAttribute('data-playing');
        if (restoreFocus) play.focus({ preventScroll: true });
        if (active === demo) active = undefined;
      },
    };
    demos.push(demo);
    play.hidden = false;
    fallback.hidden = true;

    play.addEventListener('click', async () => {
      if (active && active !== demo) active.reset(false);
      active = demo;
      const attempt = ++generation;
      status.textContent = 'Opening the preview…';
      fallback.hidden = true;
      if (!video.hasAttribute('src')) video.src = source;
      // Leave supported native controls available, including pause and seek.
      video.controls = true;
      card.setAttribute('data-playing', '');
      play.hidden = true;
      close.hidden = false;
      video.focus({ preventScroll: true });
      try {
        await video.play();
        if (active === demo && generation === attempt) status.textContent = '';
      } catch {
        // A newer choice can interrupt a pending play. That is not an error.
        if (active !== demo || generation !== attempt) return;
        demo.reset(document.activeElement === video || document.activeElement === close);
        status.textContent = 'This preview could not play here.';
        fallback.hidden = false;
      }
    });
    close.addEventListener('click', () => demo.reset(true));
    video.addEventListener('ended', () => demo.reset(document.activeElement === video || document.activeElement === close));
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && active === demo) {
        event.preventDefault();
        demo.reset(true);
      }
    });
  }
  window.addEventListener('pagehide', () => {
    for (const demo of demos) demo.reset(false);
  });
})();
