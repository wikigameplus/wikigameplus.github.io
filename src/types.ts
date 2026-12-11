// Core domain types shared by the game engine, analysis and backend sync.

export type LinkRegion =
  | 'lead'
  | 'body'
  | 'infobox'
  | 'navbox'
  | 'seealso'
  | 'hatnote'
  | 'caption'
  | 'appendix';

export const ALL_REGIONS: LinkRegion[] = [
  'lead',
  'body',
  'infobox',
  'navbox',
  'seealso',
  'hatnote',
  'caption',
  'appendix',
];

/** One playable link in a rendered article. */
export interface ArticleLink {
  /** Index in document order; also the `data-wg` attribute value. */
  i: number;
  /** Link target title as written in the article (may be a redirect). */
  title: string;
  /** Anchor text. */
  text: string;
  region: LinkRegion;
  /** Enclosing h2 heading text ('' for the lead). */
  section: string;
  /** Target is a redirect (`mw-redirect`); canonical title resolved later. */
  redirect: boolean;
  /** Rank among classic "first link" candidates (body paragraph, not in parentheses/italics), else null. */
  firstRank: number | null;
}

export interface ProcessedArticle {
  title: string;
  revId: number;
  html: string;
  links: ArticleLink[];
  categories: string[];
}

/** What the game remembers about a page the player saw. */
export interface PageRecord {
  title: string;
  revId: number;
  categories: string[];
  links: ArticleLink[];
  /** Vertical position (0..1 of article height) per link index, measured when leaving the page. */
  linkPos?: number[];
}

export interface Ruleset {
  back: boolean;
  find: boolean;
  timeLimitSec: number | null;
  clickLimit: number | null;
  /** Target only counts when reached on exactly this click; missing it loses. */
  exactClicks: number | null;
  bannedTitles: string[];
  bannedCategories: string[];
  regions: LinkRegion[];
  /** Only the first N classic first-link candidates are clickable. */
  firstLinks: number | null;
  /** Must be visited in order before the target counts. */
  checkpoints: string[];
  showTargetSummary: boolean;
  /** Live warm/cold indicator during play. */
  hints: boolean;
}

export interface Puzzle {
  start: string;
  target: string;
  rules: Ruleset;
}

export type GameMode = 'standard' | 'daily' | 'challenge' | 'custom' | 'race';
export type GameStatus = 'playing' | 'won' | 'lost' | 'abandoned';

export interface Move {
  i: number;
  from: string;
  to: string;
  /** Clicked link index on `from`, null for a Back move. */
  linkIndex: number | null;
  viaBack: boolean;
  /** Active game time (ms) at the moment of the click. */
  t: number;
  /** Time spent on `from` before clicking (ms, excludes loading). */
  dwellMs: number;
  /** Time spent loading `to` (ms). */
  loadMs: number;
  /** Max scroll depth reached on `from` (0..1). */
  scrollMax: number;
  /** Time until first scroll on `from` (ms), null if never scrolled. */
  firstScrollMs: number | null;
  linkRegion: LinkRegion | null;
  linkSection: string | null;
  linkPosPct: number | null;
  anchorText: string | null;
  findUsed: boolean;
  /** Find-in-page attempts while find was disabled. */
  findBlocked: number;
  /** Tab was hidden while on `from`. */
  hidden: boolean;
}

export interface Game {
  id: string;
  mode: GameMode;
  challengeId?: string;
  /** Leaderboard id: `daily-YYYY-MM-DD` or `seed-<hash>`. */
  boardId?: string;
  /** Multiplayer room code and round this game was raced in. */
  roomId?: string;
  round?: number;
  puzzle: Puzzle;
  startedAt: number;
  endedAt: number | null;
  status: GameStatus;
  lostReason?: string;
  /** Total active time (excludes article loading). */
  activeMs: number;
  /** path[0] = start, path[k] = page after move k. */
  path: string[];
  moves: Move[];
  /** Keyed by canonical title. */
  pages: Record<string, PageRecord>;
  /** Number of checkpoints reached. */
  checkpointsHit: number;
}

// ---------- Analysis ----------

/** Distance interval: exact when min === max; max = Infinity means unbounded. */
export interface Dist {
  min: number;
  max: number;
}

export type Grade =
  | 'best'
  | 'good'
  | 'unclear'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'missed-win';

export interface Alternative {
  i: number;
  title: string;
  canonical: string;
  text: string;
  d: Dist;
  region: LinkRegion;
  section: string;
  posPct: number | null;
}

export interface MoveAnalysis {
  i: number;
  from: string;
  to: string;
  goal: string;
  dFrom: Dist;
  dTo: Dist;
  /** Best distance reachable with one allowed click from `from`. */
  best: Dist;
  grade: Grade;
  /** Allowed links on `from` strictly better than the chosen one (best first, max 5). */
  alternatives: Alternative[];
  /** Number of allowed links on `from` achieving `best` (when exact). */
  bestCount: number;
  targetWasLinked: boolean;
  /** The clicked link really existed on `from` (or was a Back move). */
  hopValid: boolean;
  /** `to` had already been visited earlier in the game. */
  loop: boolean;
}

export interface OptimalPath {
  goal: string;
  from: string;
  d: Dist;
  /** One shortest path when it could be reconstructed. */
  path: string[] | null;
  /** Number of distinct shortest first steps (when exact). */
  firstSteps: number | null;
}

export interface Enrichment {
  /** Cosine similarity of each path page's lead to the final target's lead. */
  sim: (number | null)[];
  /** Number of articles linking to each path page (CirrusSearch linksto). */
  inDegree: (number | null)[];
  /** Number of unique article links on each path page. */
  outDegree: (number | null)[];
  /** Average daily pageviews (last 30 days). */
  pageviews: (number | null)[];
  topics: TopicInfo[];
  phases: PhaseReport;
}

export interface TopicInfo {
  title: string;
  qid: string | null;
  /** Most specific "instance of" label. */
  label: string | null;
  domain: TopicDomain;
}

export type TopicDomain =
  | 'Person'
  | 'Place'
  | 'Organism'
  | 'Creative work'
  | 'Organization'
  | 'Event'
  | 'Science'
  | 'Concept'
  | 'Other';

export type Strategy = 'hub-first' | 'direct' | 'wandering' | 'instant';

export interface PhaseReport {
  strategy: Strategy;
  /** Path index of the most hub-like page (zoom-out peak), null if none. */
  pivot: number | null;
  /** Path indices in the zoom-out phase (start..pivot). */
  zoomOut: [number, number] | null;
  /** Path indices in the home-in phase (pivot..end). */
  homeIn: [number, number] | null;
  /** Similarity change over the home-in phase. */
  homeInSimGain: number | null;
  summary: string;
}

export interface Analysis {
  gameId: string;
  version: number;
  provider: 'live' | 'graph';
  createdAt: number;
  /** Goal per path index (checkpoint or target). */
  goals: string[];
  /** Distance of each path page to its goal at that step. */
  dByStep: Dist[];
  /** Optimal path per segment (start → cp1 → … → target). */
  optimal: OptimalPath[];
  moves: MoveAnalysis[];
  /** 0..100 */
  accuracy: number;
  /** optimal clicks / actual clicks (0..1) for won games with known optimum. */
  efficiency: number | null;
  gradeCounts: Record<Grade, number>;
  /** Limits of the analysis (incomplete backlink sets, budgets hit…). */
  notes: string[];
  enrichment?: Enrichment;
}
