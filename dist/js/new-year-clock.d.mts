export type NewYearState = { phase: 'hidden' | 'countdown' | 'celebrate'; hours: string; minutes: string; seconds: string };
export const START: number;
export const MIDNIGHT: number;
export const END: number;
export function countdownAt(now?: number): NewYearState;
export function watchCountdown(render: (value: NewYearState) => void): () => void;
