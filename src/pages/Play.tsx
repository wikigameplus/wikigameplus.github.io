import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { RaceBar, RaceStandings } from '../components/RaceStandings';
import '../styles/multiplayer.css';
import { BoardScore, GameScore } from '../components/ScoreCurve';
import { runOfGame, scoreRun } from '../lib/score';
import { useRoom } from '../store/room';
import { Link, useBlocker, useLocation, useNavigate, useSearchParams } from 'react-router';
import { ArticleView, measureLinks } from '../components/ArticleView';
import { GameHud } from '../components/GameHud';
import { db } from '../lib/db';
import { submitResult } from '../lib/firebase/boards';
import { formatDuration } from '../lib/format';
import { generateChallengePuzzle, generatePuzzle } from '../lib/puzzles';
import { CHALLENGES, decodePuzzle, describeRules, seedBoardId, type Difficulty } from '../lib/rules';
import { getSummaries, type Summary } from '../lib/wiki/api';
import { prefetchArticle, useGame, type GameMeta } from '../store/game';
import type { Game, Puzzle } from '../types';
import '../styles/play.css';

interface PlayState {
  puzzle: Puzzle;
  meta: GameMeta;
  /** Unfinished saved game to continue instead of starting fresh. */
  resume?: Game;
}

function isPlayState(x: unknown): x is PlayState {
  return !!x && typeof x === 'object' && 'puzzle' in x && 'meta' in x;
}

function resumeIdOf(x: unknown): string | null {
  return !!x && typeof x === 'object' && 'resumeId' in x && typeof x.resumeId === 'string' ? x.resumeId : null;
}

/** Puzzle source described by the URL (or router state), so "New puzzle" can regenerate it. */
function useSetup() {
  const location = useLocation();
  const [params] = useSearchParams();
  const [setup, setSetup] = useState<PlayState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const regenerable = !isPlayState(location.state) && !resumeIdOf(location.state) && !params.get('seed');

  useEffect(() => {
    const ac = new AbortController();
    setSetup(null);
    setError(null);
    (async () => {
      if (isPlayState(location.state)) return location.state;
      const resumeId = resumeIdOf(location.state);
      if (resumeId) {
        const saved = await db.games.get(resumeId);
        if (!saved || saved.status !== 'playing') throw new Error('That game is already finished.');
        const meta: GameMeta = { mode: saved.mode, challengeId: saved.challengeId, boardId: saved.boardId };
        return { puzzle: saved.puzzle, meta, resume: saved } satisfies PlayState;
      }
      const seed = params.get('seed');
      if (seed) {
        const puzzle = decodePuzzle(seed);
        if (!puzzle) throw new Error('This puzzle link is invalid.');
        return { puzzle, meta: { mode: 'custom', boardId: seedBoardId(puzzle) } } satisfies PlayState;
      }
      const challenge = params.get('challenge');
      if (challenge) {
        if (!CHALLENGES.some((c) => c.id === challenge)) throw new Error(`Unknown challenge "${challenge}".`);
        const puzzle = await generateChallengePuzzle(challenge, ac.signal);
        return { puzzle, meta: { mode: 'challenge', challengeId: challenge } } satisfies PlayState;
      }
      const difficulty = (['easy', 'medium', 'hard'] as const).find((d) => d === params.get('difficulty')) ?? 'easy';
      const puzzle = await generatePuzzle(difficulty satisfies Difficulty, undefined, { signal: ac.signal });
      return { puzzle, meta: { mode: 'standard' } } satisfies PlayState;
    })()
      .then((s) => {
        if (!ac.signal.aborted) setSetup(s);
      })
      .catch((err: unknown) => {
        if (!ac.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      });
    return () => ac.abort();
  }, [location.key, location.state, params, version]);

  return { setup, error, regenerable, regenerate: () => setVersion((v) => v + 1) };
}

function Intro({ setup, onStart, onReroll }: { setup: PlayState; onStart: () => void; onReroll?: () => void }) {
  const { puzzle, meta } = setup;
  const [summaries, setSummaries] = useState<Map<string, Summary>>(new Map());
  const loading = useGame((s) => s.loading);
  const error = useGame((s) => s.error);
  const challenge = CHALLENGES.find((c) => c.id === meta.challengeId);
  const rules = describeRules(puzzle.rules);

  useEffect(() => {
    const ac = new AbortController();
    prefetchArticle(puzzle.start); // so Start shows the first article instantly
    getSummaries([puzzle.start, puzzle.target], ac.signal).then(setSummaries).catch(() => {});
    return () => ac.abort();
  }, [puzzle.start, puzzle.target]);

  const card = (title: string, label: string, hidden = false) => {
    const s = summaries.get(title);
    return (
      <div className="card intro-page">
        <span className="label muted small">{label}</span>
        <h2>{title}</h2>
        {hidden ? (
          <p className="muted">Description hidden in this mode.</p>
        ) : (
          <>
            {s?.thumbnail && <img src={s.thumbnail} alt="" />}
            {s?.description && <p><em>{s.description}</em></p>}
            {s?.extract && <p className="small">{s.extract}</p>}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="page-narrow">
      <div className="card-dark intro-card stack">
        <div className="row">
          <h1 className="row intro-title">
            <span className="icon-tile lg">
              <Icon name={meta.mode === 'daily' ? 'calendar' : challenge ? challenge.icon : meta.mode === 'custom' ? 'wrench' : 'dice'} size={26} />
            </span>
            {meta.mode === 'daily' ? 'daily' : challenge ? challenge.name.toLowerCase() : meta.mode === 'custom' ? 'custom' : 'standard'}
          </h1>
          <div className="spacer" />
          {onReroll && (
            <button className="btn btn-ghost-light" onClick={onReroll} disabled={loading}>
              <Icon name="dice" size={16} /> new pair
            </button>
          )}
        </div>
        {challenge && <p className="muted intro-blurb">{challenge.blurb}</p>}
        <div className="intro-pair">
          {card(puzzle.start, 'Start')}
          <div className="intro-arrow">
            <Icon name="arrow-right" size={22} />
          </div>
          {card(puzzle.target, 'Target', !puzzle.rules.showTargetSummary)}
        </div>
        {puzzle.rules.checkpoints.length > 0 && (
          <p>
            <Icon name="flag" size={16} /> Checkpoints, in order: <strong>{puzzle.rules.checkpoints.join(' → ')}</strong>
          </p>
        )}
        <ul className="intro-rules muted">
          <li>Click links inside the article to reach the target. No search, no typing URLs.</li>
          {rules.length ? rules.map((r) => <li key={r}>{r}</li>) : <li>Back allowed (counts as a click), find-in-page allowed.</li>}
          <li>The timer pauses while articles load.</li>
        </ul>
        {error && <p className="error">{error}</p>}
        <button className="btn btn-light btn-lg intro-go" onClick={onStart} disabled={loading}>
          {loading ? <span className="spinner" /> : <Icon name="play" size={16} />} start
        </button>
      </div>
    </div>
  );
}

function Result({ onAgain }: { onAgain?: () => void }) {
  const game = useGame((s) => s.game)!;
  const [icon, title]: [IconName, string] =
    game.status === 'won' ? ['check-circle', 'Target reached!'] : game.status === 'lost' ? ['x-circle', 'Run over'] : ['flag', 'You gave up'];
  return (
    <div className="result-overlay">
      <div className="card-dark result-card stack">
        <h2 className={`row result-title result-${game.status}`}>
          <Icon name={icon} size={26} /> {title}
        </h2>
        {game.lostReason && <p className="muted">{game.lostReason}</p>}
        <div className="row">
          <div className="stat"><span className="value">{game.moves.length}</span><span className="label">clicks</span></div>
          <div className="stat"><span className="value">{formatDuration(game.activeMs)}</span><span className="label">time</span></div>
          <div className="stat"><span className="value">{new Set(game.path).size}</span><span className="label">pages</span></div>
        </div>
        <p className="small muted">{game.path.join(' › ')}</p>
        {game.roomId && game.round ? (
          <RaceResult roomId={game.roomId} round={game.round} />
        ) : (
          game.status !== 'playing' &&
          (game.boardId ? <BoardScore game={game} analysis={null} /> : <GameScore game={game} analysis={null} par={null} />)
        )}
        <div className="row">
          {game.roomId && (
            <Link className="btn btn-light" to={`/room/${game.roomId}`}>
              <Icon name="arrow-left" size={16} /> back to the room
            </Link>
          )}
          <Link className={game.roomId ? 'btn btn-ghost-light' : 'btn btn-light'} to={`/analysis/${game.id}`}>
            <Icon name="chart" size={16} /> analyze this game
          </Link>
          {onAgain && (
            <button className="btn btn-ghost-light" onClick={onAgain}>
              <Icon name="dice" size={16} /> play again
            </button>
          )}
          <Link className="btn btn-ghost-light" to="/">
            home
          </Link>
        </div>
      </div>
    </div>
  );
}

/** Live standings of the round this game belongs to. */
function RaceResult({ roomId, round }: { roomId: string; round: number }) {
  const racers = useRoom((s) => s.racers);
  const code = useRoom((s) => s.code);
  if (code !== roomId) return <p className="muted small">You are no longer connected to room {roomId}.</p>;
  return (
    <div className="stack">
      <h3 className="race-result-title">round {round}</h3>
      <RaceStandings racers={racers} round={round} />
    </div>
  );
}

/** Mirrors this player's race progress into the room so opponents see it live. */
function useRaceSync() {
  const game = useGame((s) => s.game);
  const updateSelf = useRoom((s) => s.updateSelf);
  const roomCode = useRoom((s) => s.code);
  // `game` changes identity only on clicks and when the run ends, so this publishes exactly then.
  useEffect(() => {
    if (!game?.roomId || game.roomId !== roomCode || !game.round) return;
    updateSelf({
      round: game.round,
      status: game.status,
      clicks: game.moves.length,
      timeMs: Math.round(game.activeMs),
      current: game.path[game.path.length - 1] ?? null,
      score: game.status === 'playing' ? null : scoreRun(runOfGame(game, null), null).total,
    });
  }, [game, roomCode, updateSelf]);
}

function LiveRaceBar({ roomId, round }: { roomId: string; round: number }) {
  const racers = useRoom((s) => s.racers);
  const code = useRoom((s) => s.code);
  return code === roomId ? <RaceBar racers={racers} round={round} /> : null;
}

export function Play() {
  const { setup, error, regenerable, regenerate } = useSetup();
  const navigate = useNavigate();
  const game = useGame((s) => s.game);
  const page = useGame((s) => s.page);
  const loading = useGame((s) => s.loading);
  const pendingTitle = useGame((s) => s.pendingTitle);
  const gameError = useGame((s) => s.error);
  const notice = useGame((s) => s.notice);
  const store = useGame.getState;
  const [targetSummary, setTargetSummary] = useState<Summary | null>(null);
  const submitted = useRef<string | null>(null);

  // Fresh store per visit; abandon in-progress games when leaving.
  useEffect(() => {
    store().reset();
    return () => {
      store().giveUp();
      store().reset();
    };
  }, [store]);

  useRaceSync();

  // Races start straight away: the room already ran the countdown.
  useEffect(() => {
    if (setup?.meta.mode === 'race' && !store().game && !store().loading) void store().start(setup.puzzle, setup.meta);
  }, [setup, store]);

  // Daily: one attempt only (a resumed attempt is that attempt).
  useEffect(() => {
    if (setup?.meta.mode !== 'daily' || !setup.meta.boardId || setup.resume) return;
    db.games.where('boardId').equals(setup.meta.boardId).count().then((n) => {
      if (n > 0 && !store().game) navigate('/daily', { replace: true });
    });
  }, [setup, navigate, store]);

  useEffect(() => {
    if (setup?.resume && !store().game) void store().resume(setup.resume);
  }, [setup, store]);

  // Reloading or closing the tab keeps the clock honest for a later resume.
  useEffect(() => {
    const onHide = () => store().checkpoint();
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [store]);

  useEffect(() => {
    if (!game?.puzzle.rules.showTargetSummary) {
      setTargetSummary(null);
      return;
    }
    const target = game.puzzle.target;
    getSummaries([target]).then((m) => setTargetSummary(m.get(target) ?? null)).catch(() => {});
  }, [game?.puzzle.target, game?.puzzle.rules.showTargetSummary]);

  // Report finished ranked games once.
  useEffect(() => {
    if (!game || game.status === 'playing' || !game.boardId || submitted.current === game.id) return;
    submitted.current = game.id;
    submitResult(game).catch((err: unknown) => console.warn('Result submission failed', err));
  }, [game]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') store().noteHidden();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [store]);

  const playing = game?.status === 'playing';
  const blocker = useBlocker(({ currentLocation, nextLocation }) => playing === true && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm('Leave this game? It will count as given up.')) {
      store().giveUp();
      blocker.proceed();
    } else {
      blocker.reset();
    }
  }, [blocker, store]);

  useEffect(() => {
    if (!playing) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [playing]);

  const onBack = () => {
    const root = document.querySelector<HTMLElement>('.wiki-html');
    store().goBack(root && page ? measureLinks(root, page.links.length) : []);
  };
  const onGiveUp = () => {
    if (window.confirm('Give up this game?')) store().giveUp();
  };
  const onScrollDepth = useCallback((d: number) => store().noteScroll(d), [store]);
  const onFindUsed = useCallback(() => store().noteFind(), [store]);
  const onFindBlocked = useCallback(() => store().noteFindBlocked(), [store]);

  if (error) {
    return (
      <div className="page-narrow">
        <p className="error">{error}</p>
        <Link to="/" className="btn">Home</Link>
      </div>
    );
  }
  if (!setup) {
    return (
      <div className="page-narrow row">
        <span className="spinner" /> Picking a puzzle…
      </div>
    );
  }
  if ((!game || !page) && setup.resume) {
    return (
      <div className="page-narrow row">
        {gameError ? <p className="error">{gameError}</p> : <><span className="spinner" /> Resuming your game…</>}
      </div>
    );
  }
  if (!game || !page) {
    if (setup.meta.mode === 'race') {
      return (
        <div className="page-narrow row">
          {gameError ? <p className="error">{gameError}</p> : <><span className="spinner" /> Loading the start article…</>}
        </div>
      );
    }
    return <Intro setup={setup} onStart={() => store().start(setup.puzzle, setup.meta)} onReroll={regenerable ? regenerate : undefined} />;
  }

  return (
    <div className="play">
      <GameHud targetSummary={targetSummary} onBack={onBack} onGiveUp={onGiveUp} />
      {game.roomId && game.round ? <LiveRaceBar roomId={game.roomId} round={game.round} /> : null}
      {(notice || gameError) && (
        <div className={`play-notice ${gameError ? 'error' : ''}`} onClick={() => store().setNotice(null)}>
          {gameError ?? notice}
        </div>
      )}
      <ArticleView
        page={page}
        rules={game.puzzle.rules}
        disabled={loading || game.status !== 'playing'}
        pendingTitle={pendingTitle}
        onLinkClick={(i, pos, all) => store().clickLink(i, pos, all)}
        onLinkIntent={(i) => prefetchArticle(page.links[i].title)}
        onScrollDepth={onScrollDepth}
        onFindUsed={onFindUsed}
        onFindBlocked={onFindBlocked}
      />
      {game.status !== 'playing' && <Result onAgain={regenerable ? () => { store().reset(); regenerate(); } : undefined} />}
    </div>
  );
}
