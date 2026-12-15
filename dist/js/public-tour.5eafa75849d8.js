'use strict';

(function initPublicTour() {
  const tour = document.querySelector('[data-public-tour]');
  if (!tour) return;
  const tabs = Array.from(tour.querySelectorAll('[data-tour-tab]'));
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
  const list = tabs[0]?.parentElement;
  if (!list || panels.some(panel => !panel || !tour.contains(panel))) return;

  list.setAttribute('role', 'tablist');
  tabs.forEach((tab, index) => {
    tab.setAttribute('role', 'tab');
    panels[index].setAttribute('role', 'tabpanel');
    panels[index].setAttribute('aria-labelledby', tab.id);
    panels[index].tabIndex = 0;
    tab.addEventListener('click', () => select(index));
    tab.addEventListener('keydown', event => {
      const rtl = getComputedStyle(list).direction === 'rtl';
      const next = {
        ArrowLeft: index + (rtl ? 1 : -1),
        ArrowRight: index + (rtl ? -1 : 1),
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (typeof next !== 'number') return;
      event.preventDefault();
      select((next + tabs.length) % tabs.length, true);
    });
  });
  function select(index, focus) {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    if (focus) tabs[index].focus();
  }
  select(0);
  list.hidden = false;
})();
