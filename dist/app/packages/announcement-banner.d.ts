export const ANNOUNCEMENT_CHANGED: string;
export const ANNOUNCEMENT_DELAY_MS: number;
export const ANNOUNCEMENT_VISIBLE_MS: number;
export const ANNOUNCEMENT_FADE_MS: number;
export function safeAnnouncementPath(value: unknown): string | null;
export function startAnnouncementBanner(node: HTMLElement, options: {
  load: (signal: AbortSignal) => Promise<unknown>;
  identity: () => string;
  resolveLink?: (value: string) => string;
  onLink?: (event: MouseEvent, href: string) => void;
  interval?: number;
}): () => void;
