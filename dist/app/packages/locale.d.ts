export function currentLocale(): string;
export function localeRevision(): number;
export function t(key: string, fallback?: string): string;
export function onLocaleChange(handler: () => void): () => void;
export function loadLocale(serverId?: string): Promise<unknown>;
export function resetLocale(): void;
export function setPreference(locale: string | null): Promise<string>;
