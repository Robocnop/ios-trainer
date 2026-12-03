export interface ScoreSummary {
  points: number;
  parfaitsSansPlan: number;
  reussis: number;
}
export function exercisePoints(rec: unknown): number;
export function computeScore(data: unknown): ScoreSummary;
