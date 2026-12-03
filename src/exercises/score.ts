/** Score sur 100 : proportion d'objectifs atteints, arrondie. */
export function examScore(states: boolean[]): number {
  if (!states.length) return 0;
  return Math.round((100 * states.filter(Boolean).length) / states.length);
}

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}
