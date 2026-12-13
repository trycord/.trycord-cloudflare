export const SETTINGS_PRESENTATION_KEY = 'trycord.settings.presentation.v1';
export const SETTINGS_PRESENTATION_EVENT = 'trycord:settings-presentation';
let temporary;

export function readSettingsPresentation() {
  if (temporary) return temporary;
  try {
    return localStorage.getItem(SETTINGS_PRESENTATION_KEY) === 'advanced' ? 'advanced' : 'basic';
  } catch {
    return 'basic';
  }
}

export function changeSettingsPresentation(mode) {
  if (mode !== 'basic' && mode !== 'advanced') return;
  try {
    localStorage.setItem(SETTINGS_PRESENTATION_KEY, mode);
    temporary = undefined;
  } catch {
    temporary = mode;
  }
  window.dispatchEvent(new Event(SETTINGS_PRESENTATION_EVENT));
}

export function watchSettingsPresentation(update) {
  const storage = (event) => {
    if (event.key === SETTINGS_PRESENTATION_KEY || event.key === null) {
      temporary = undefined;
      update();
    }
  };
  window.addEventListener(SETTINGS_PRESENTATION_EVENT, update);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(SETTINGS_PRESENTATION_EVENT, update);
    window.removeEventListener('storage', storage);
  };
}
