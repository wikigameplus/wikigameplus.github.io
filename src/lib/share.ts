import type { Analysis, Game, Grade } from '../types';
import { formatDuration } from './format';
import { CHALLENGES, encodePuzzle } from './rules';
import { parOf, runOfGame, scoreRun } from './score';

const GRADE_EMOJI: Record<Grade, string> = {
  best: '🟩',
  good: '🟩',
  unclear: '⬜',
  inaccuracy: '🟨',
  mistake: '🟧',
  blunder: '🟥',
  'missed-win': '🟥',
};
const EMOJI_PER_LINE = 10;

function title(game: Game): string {
  switch (game.mode) {
    case 'daily': {
      const date = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(game.boardId ?? '')?.[1];
      return date ? `WikiGame+ Daily ${date}` : 'WikiGame+ Daily (replay)';
    }
    case 'challenge': {
      const preset = CHALLENGES.find((c) => c.id === game.challengeId);
      return preset ? `WikiGame+ Challenge: ${preset.name}` : 'WikiGame+ Challenge';
    }
    case 'custom':
      return 'WikiGame+ Custom';
    case 'race':
      return 'WikiGame+ Multiplayer race';
    default:
      return 'WikiGame+';
  }
}

/** URL that lets a friend play the same puzzle. */
export function shareUrl(game: Game): string {
  const origin = window.location.origin;
  return game.mode === 'daily' && game.boardId?.startsWith('daily-')
    ? `${origin}/daily`
    : `${origin}/play?seed=${encodePuzzle(game.puzzle)}`;
}

/**
 * Wordle-style, spoiler-free result: one emoji per click (graded when analysed),
 * ↩️ for Back, 🎯 for the winning click or ❌ after a loss.
 */
export function shareText(game: Game, analysis: Analysis | null): string {
  const grades = new Map(analysis?.moves.map((m) => [m.i, m.grade]));
  const won = game.status === 'won';
  const emoji = game.moves.map((m, k) => {
    if (won && k === game.moves.length - 1) return '🎯';
    if (m.viaBack) return '↩️';
    const g = grades.get(m.i);
    return g ? GRADE_EMOJI[g] : '⬜';
  });
  if (!won && game.status !== 'playing') emoji.push('❌');
  const rows: string[] = [];
  for (let k = 0; k < emoji.length; k += EMOJI_PER_LINE) rows.push(emoji.slice(k, k + EMOJI_PER_LINE).join(''));

  const clicks = game.moves.length;
  const stats = [`${clicks} click${clicks === 1 ? '' : 's'}`, formatDuration(game.activeMs)];
  if (analysis) stats.push(`${Math.round(analysis.accuracy)}% accuracy`);
  const score = scoreRun(runOfGame(game, analysis), parOf(analysis));
  if (score.solved && !score.provisional) stats.push(`score ${score.total}/100`);
  if (score.findPages) stats.push(`searched ${score.findPages} page${score.findPages === 1 ? '' : 's'}`);

  return [title(game), `${game.puzzle.start} → ${game.puzzle.target}`, ...rows, stats.join(' · '), shareUrl(game)].join(
    '\n',
  );
}
