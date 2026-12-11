import type { Dist, Grade } from '../../types';

export const GRADE_WEIGHT: Record<Grade, number> = {
  best: 100,
  good: 85,
  unclear: 60,
  inaccuracy: 50,
  mistake: 20,
  blunder: 0,
  'missed-win': 0,
};

export const GRADE_LABEL: Record<Grade, string> = {
  best: 'Best',
  good: 'Good',
  unclear: 'Unclear',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
  'missed-win': 'Missed win',
};

export const GRADE_ORDER: Grade[] = ['best', 'good', 'unclear', 'inaccuracy', 'mistake', 'blunder', 'missed-win'];

/**
 * Chess-style grade of one click.
 * - `dFrom`: distance of the page clicked from, `dTo`: of the page landed on.
 * - `best`: best distance reachable with one allowed click from `from`.
 * Loss = how many clicks worse than the best allowed option the choice was.
 */
export function gradeMove(input: { dFrom: Dist; dTo: Dist; best: Dist; targetWasLinked: boolean }): Grade {
  const { dFrom, dTo, best, targetWasLinked } = input;
  if (dTo.max === 0) return 'best';
  if (targetWasLinked) return 'missed-win';
  const lossMax = dTo.max - best.min;
  if (lossMax <= 0) return 'best';
  const lossMin = Math.max(0, dTo.min - best.max);
  if (lossMin >= 3) return 'blunder';
  if (lossMin === 2) return 'mistake';
  if (lossMin === 1) return 'inaccuracy';
  // Uncertain: credit moves that provably got closer.
  return dTo.max < dFrom.min ? 'good' : 'unclear';
}

export function accuracyOf(grades: Grade[]): number {
  if (!grades.length) return 0;
  return Math.round(grades.reduce((sum, g) => sum + GRADE_WEIGHT[g], 0) / grades.length);
}
