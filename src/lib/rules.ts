import type { IconName } from '../components/Icon';
import { ALL_REGIONS, type ArticleLink, type LinkRegion, type Puzzle, type Ruleset } from '../types';
import { hashString } from './rng';

export const DEFAULT_RULES: Ruleset = {
  back: true,
  find: true,
  timeLimitSec: null,
  clickLimit: null,
  exactClicks: null,
  bannedTitles: [],
  bannedCategories: [],
  regions: [...ALL_REGIONS],
  firstLinks: null,
  checkpoints: [],
  showTargetSummary: true,
  hints: false,
};

export const REGION_LABELS: Record<LinkRegion, string> = {
  lead: 'Lead section',
  body: 'Article body',
  infobox: 'Infobox',
  navbox: 'Navigation boxes',
  seealso: '"See also"',
  hatnote: 'Hatnotes',
  caption: 'Image captions',
  appendix: 'References / external sections',
};

export type LinkVerdict = { ok: true } | { ok: false; reason: string };

const lower = (s: string) => s.toLowerCase();

export function isLinkAllowed(link: ArticleLink, rules: Ruleset): LinkVerdict {
  if (!rules.regions.includes(link.region)) {
    return { ok: false, reason: `${REGION_LABELS[link.region]} links are disabled` };
  }
  if (rules.firstLinks !== null && (link.firstRank === null || link.firstRank >= rules.firstLinks)) {
    return { ok: false, reason: `Only the first ${rules.firstLinks} body links are allowed` };
  }
  if (rules.bannedTitles.some((t) => lower(t) === lower(link.title))) {
    return { ok: false, reason: 'Forbidden article' };
  }
  return { ok: true };
}

/** Reason the player may not stand on this page, or null. */
export function bannedLanding(title: string, categories: string[], rules: Ruleset): string | null {
  if (rules.bannedTitles.some((t) => lower(t) === lower(title))) return `"${title}" is forbidden`;
  const banned = new Set(rules.bannedCategories.map(lower));
  const hit = categories.find((c) => banned.has(lower(c)));
  return hit ? `"${title}" is in the forbidden category "${hit}"` : null;
}

/** Human-readable rule lines for intro and result screens. */
export function describeRules(rules: Ruleset): string[] {
  const out: string[] = [];
  if (!rules.back) out.push('No Back button');
  if (!rules.find) out.push('No find-in-page');
  if (rules.timeLimitSec) out.push(`Time limit: ${Math.round(rules.timeLimitSec / 60 * 10) / 10} min`);
  if (rules.clickLimit) out.push(`Click limit: ${rules.clickLimit}`);
  if (rules.exactClicks) out.push(`Arrive on exactly click ${rules.exactClicks}`);
  if (rules.firstLinks) out.push(`Only the first ${rules.firstLinks} body links per page`);
  if (rules.regions.length < ALL_REGIONS.length) {
    out.push(`Links allowed only in: ${rules.regions.map((r) => REGION_LABELS[r]).join(', ')}`);
  }
  if (rules.bannedTitles.length) out.push(`Forbidden: ${rules.bannedTitles.join(', ')}`);
  if (rules.bannedCategories.length) out.push(`Forbidden categories: ${rules.bannedCategories.join(', ')}`);
  if (rules.checkpoints.length) out.push(`Checkpoints in order: ${rules.checkpoints.join(' → ')}`);
  if (rules.hints) out.push('Warm/cold hints on');
  if (!rules.showTargetSummary) out.push('Target description hidden');
  return out;
}

// ---------- Seeds (shareable puzzles) ----------

function toBase64Url(s: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Only rule fields that differ from the defaults, in a stable key order. */
function rulesDiff(rules: Ruleset): Partial<Ruleset> {
  const diff: Partial<Ruleset> = {};
  for (const key of Object.keys(DEFAULT_RULES).sort() as (keyof Ruleset)[]) {
    if (JSON.stringify(rules[key]) !== JSON.stringify(DEFAULT_RULES[key])) {
      Object.assign(diff, { [key]: rules[key] });
    }
  }
  return diff;
}

export function encodePuzzle(p: Puzzle): string {
  return toBase64Url(JSON.stringify({ s: p.start, t: p.target, r: rulesDiff(p.rules) }));
}

const RULE_KINDS: Record<keyof Ruleset, 'bool' | 'count' | 'strings'> = {
  back: 'bool',
  find: 'bool',
  showTargetSummary: 'bool',
  hints: 'bool',
  timeLimitSec: 'count',
  clickLimit: 'count',
  exactClicks: 'count',
  firstLinks: 'count',
  bannedTitles: 'strings',
  bannedCategories: 'strings',
  regions: 'strings',
  checkpoints: 'strings',
};

export function decodePuzzle(seed: string): Puzzle | null {
  try {
    const raw: unknown = JSON.parse(fromBase64Url(seed));
    if (!raw || typeof raw !== 'object' || !('s' in raw) || !('t' in raw)) return null;
    const { s, t } = raw;
    if (typeof s !== 'string' || typeof t !== 'string' || !s || !t) return null;
    const r: Record<string, unknown> = 'r' in raw && raw.r && typeof raw.r === 'object' ? { ...raw.r } : {};
    const rules: Ruleset = { ...DEFAULT_RULES };
    for (const key of Object.keys(DEFAULT_RULES) as (keyof Ruleset)[]) {
      const value = r[key];
      if (value === undefined) continue;
      const kind = RULE_KINDS[key];
      const valid =
        kind === 'bool'
          ? typeof value === 'boolean'
          : kind === 'count'
            ? value === null || (typeof value === 'number' && Number.isFinite(value) && value > 0)
            : Array.isArray(value) && value.every((x) => typeof x === 'string');
      if (valid) Object.assign(rules, { [key]: value });
    }
    rules.regions = rules.regions.filter((x) => ALL_REGIONS.includes(x));
    return { start: s, target: t, rules };
  } catch {
    return null;
  }
}

/** Stable leaderboard id for a puzzle shared by seed. */
export function seedBoardId(p: Puzzle): string {
  return `seed-${hashString(encodePuzzle(p)).toString(36)}`;
}

// ---------- Challenge presets ----------

export type Difficulty = 'easy' | 'medium' | 'hard';

export interface ChallengePreset {
  id: string;
  name: string;
  icon: IconName;
  blurb: string;
  rules: Partial<Ruleset>;
  difficulty: Difficulty;
  /** Fixed target (start stays random). */
  target?: string;
  /** Number of random checkpoints to add. */
  checkpoints?: number;
}

export const CHALLENGES: ChallengePreset[] = [
  {
    id: 'no-return',
    name: 'No Return',
    icon: 'lock',
    blurb: 'The Back button is gone. Every click is final.',
    rules: { back: false },
    difficulty: 'medium',
  },
  {
    id: 'blind-search',
    name: 'Blind Search',
    icon: 'eye-off',
    blurb: 'No find-in-page. You have to actually read.',
    rules: { find: false },
    difficulty: 'medium',
  },
  {
    id: 'six-max',
    name: 'Six Clicks Max',
    icon: 'target',
    blurb: 'Reach the target in at most 6 clicks.',
    rules: { clickLimit: 6 },
    difficulty: 'easy',
  },
  {
    id: 'sprint',
    name: 'Two-Minute Sprint',
    icon: 'timer',
    blurb: 'Two minutes on the clock. Speed over elegance.',
    rules: { timeLimitSec: 120 },
    difficulty: 'easy',
  },
  {
    id: 'checkpoints',
    name: 'Checkpoints',
    icon: 'flag',
    blurb: 'Pass through two checkpoints, in order, before the target.',
    rules: {},
    difficulty: 'easy',
    checkpoints: 2,
  },
  {
    id: 'forbidden',
    name: 'Forbidden Lands',
    icon: 'ban',
    blurb: 'No countries, no continents. Landing on a UN member state ends the run.',
    rules: {
      bannedTitles: ['United States', 'United Kingdom', 'Europe', 'Asia', 'Africa', 'North America', 'South America', 'Oceania', 'Earth', 'World'],
      bannedCategories: ['Member states of the United Nations'],
    },
    difficulty: 'medium',
  },
  {
    id: 'philosophy',
    name: 'Road to Philosophy',
    icon: 'book',
    blurb: 'Reach Philosophy using only the first 3 body links of each page.',
    rules: { firstLinks: 3 },
    difficulty: 'medium',
    target: 'Philosophy',
  },
  {
    id: 'lead-only',
    name: 'Lead Only',
    icon: 'file',
    blurb: 'Only links in the lead section (before the first heading) work.',
    rules: { regions: ['lead'] },
    difficulty: 'medium',
  },
  {
    id: 'exactly-six',
    name: 'Exactly Six',
    icon: 'hash',
    blurb: 'Land on the target on exactly click 6 — not before, not after.',
    rules: { exactClicks: 6 },
    difficulty: 'easy',
  },
  {
    id: 'hardcore',
    name: 'Hardcore',
    icon: 'skull',
    blurb: 'No Back, no find, no target description, hard pair.',
    rules: { back: false, find: false, showTargetSummary: false },
    difficulty: 'hard',
  },
];
