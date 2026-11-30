/** Secondes → m:ss (ex. 83 → « 1:23 »). Valeur absente ou invalide → « 0:00 ». */
export function formatTime(seconds: number): string {
  const total = Math.floor(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
