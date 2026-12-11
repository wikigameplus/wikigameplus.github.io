import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Icon } from '../components/Icon';
import { TitleSearch } from '../components/TitleSearch';
import { firebaseConfigured } from '../lib/firebase/client';
import { useAuth } from '../lib/firebase/useAuth';
import { watchPublicRooms, type PublicRoom } from '../lib/multiplayer/directory';
import { loadPlayerName, savePlayerName } from '../lib/multiplayer/name';
import { MAX_PLAYERS, newRoomCode, normalizeCode, type RoomInfo, type RoomKind, type RoomVisibility } from '../lib/multiplayer/protocol';
import { generatePuzzle } from '../lib/puzzles';
import { DEFAULT_RULES, encodePuzzle, type Difficulty } from '../lib/rules';
import { resolveTitles } from '../lib/wiki/api';
import '../styles/multiplayer.css';

type PuzzleChoice = Difficulty | 'custom';

/** Room state to seed a new room with (the host id is filled in on connect). */
async function roomInit(opts: {
  kind: RoomKind;
  visibility: RoomVisibility;
  name: string;
  maxPlayers: number;
  choice: PuzzleChoice;
  start: string;
  target: string;
}): Promise<Omit<RoomInfo, 'hostId'>> {
  let seed: string;
  if (opts.choice === 'custom') {
    const canon = await resolveTitles([opts.start, opts.target]);
    const start = canon.get(opts.start);
    const target = canon.get(opts.target);
    if (!start || !target) throw new Error('Both articles must exist on Wikipedia.');
    if (start === target) throw new Error('Start and target must differ.');
    seed = encodePuzzle({ start, target, rules: { ...DEFAULT_RULES } });
  } else {
    seed = encodePuzzle(await generatePuzzle(opts.choice));
  }
  return {
    name: opts.name,
    kind: opts.kind,
    visibility: opts.visibility,
    maxPlayers: opts.kind === '1v1' ? MAX_PLAYERS['1v1'] : opts.maxPlayers,
    phase: 'lobby',
    round: 0,
    seed,
    difficulty: opts.choice,
  };
}

export function Multiplayer() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [name, setName] = useState(() => loadPlayerName(user?.displayName));
  const [visibility, setVisibility] = useState<RoomVisibility>(firebaseConfigured ? 'public' : 'private');
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [choice, setChoice] = useState<PuzzleChoice>('easy');
  const [start, setStart] = useState('');
  const [target, setTarget] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rooms, setRooms] = useState<PublicRoom[] | null>(firebaseConfigured ? null : []);

  useEffect(() => watchPublicRooms(setRooms, (err) => {
    console.warn('Room list unavailable', err);
    setRooms([]);
  }), []);

  const go = (code: string, init?: Omit<RoomInfo, 'hostId'>) => {
    savePlayerName(name);
    navigate(`/room/${code}`, { state: init ? { init } : null });
  };

  const create = async (k: RoomKind, v: RoomVisibility, label: string) => {
    setBusy(label);
    setError(null);
    try {
      const init = await roomInit({
        kind: k,
        visibility: v,
        name: k === '1v1' ? `${name.trim() || 'Someone'}’s duel` : `${name.trim() || 'Someone'}’s race`,
        maxPlayers,
        choice: k === '1v1' && label === 'quick' ? 'easy' : choice,
        start,
        target,
      });
      go(newRoomCode(), init);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  /** Join an open public duel, or open one and wait for an opponent. */
  const quickMatch = () => {
    const open = (rooms ?? []).find((r) => r.kind === '1v1' && r.phase === 'lobby' && r.players < r.maxPlayers);
    if (open) go(open.code);
    else void create('1v1', 'public', 'quick');
  };

  const joinByCode = () => {
    const code = normalizeCode(joinCode);
    if (!code) {
      setError('Room codes are 6 letters and digits.');
      return;
    }
    go(code);
  };

  return (
    <div className="page mp">
      <header className="mp-head">
        <h1>multiplayer</h1>
        <p className="muted">Race friends or strangers on the same pair of articles, live. Every player’s clock pauses while their pages load, so it’s fair.</p>
        <label className="mp-name">
          <span className="muted small">your name</span>
          <input type="text" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} onBlur={() => setName(savePlayerName(name))} />
        </label>
      </header>

      {error && <p className="error">{error}</p>}

      <section className="mp-grid">
        <article className="card-dark game-tile">
          <div className="game-tile-head">
            <span className="icon-tile lg" style={{ ['--tile' as string]: 'var(--t-pink)' }}>
              <Icon name="target" size={26} />
            </span>
            <h2>1v1</h2>
          </div>
          <p className="muted">Head to head. First to the target wins.</p>
          <span className="spacer" />
          <div className="row">
            {firebaseConfigured && (
              <button className="btn btn-light" disabled={busy !== null || rooms === null} onClick={quickMatch}>
                {busy === 'quick' ? <span className="spinner" /> : <Icon name="play" size={14} />} quick match
              </button>
            )}
            <button className="btn btn-ghost-light" disabled={busy !== null} onClick={() => void create('1v1', 'private', 'duel')}>
              {busy === 'duel' ? <span className="spinner" /> : <Icon name="link" size={14} />} invite a friend
            </button>
          </div>
        </article>

        <article className="card-dark game-tile mp-create">
          <div className="game-tile-head">
            <span className="icon-tile lg" style={{ ['--tile' as string]: 'var(--t-green)' }}>
              <Icon name="flag" size={26} />
            </span>
            <h2>room race</h2>
          </div>
          <p className="muted">Host a room for up to 10 players and run as many rounds as you like.</p>
          <div className="mp-options">
            <div className="segmented" role="radiogroup" aria-label="Visibility">
              {(['public', 'private'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={visibility === v}
                  className={visibility === v ? 'active' : undefined}
                  disabled={v === 'public' && !firebaseConfigured}
                  title={v === 'public' ? 'Listed below for anyone to join' : 'Only people with the link or code can join'}
                  onClick={() => setVisibility(v)}
                >
                  {v}
                </button>
              ))}
            </div>
            <label className="mp-max">
              <span className="muted small">players</span>
              <input type="number" min={2} max={10} value={maxPlayers} onChange={(e) => setMaxPlayers(Math.min(10, Math.max(2, Number(e.target.value) || 2)))} />
            </label>
          </div>
          <div className="segmented" role="radiogroup" aria-label="Puzzle">
            {(['easy', 'medium', 'hard', 'custom'] as const).map((c) => (
              <button key={c} type="button" role="radio" aria-checked={choice === c} className={choice === c ? 'active' : undefined} onClick={() => setChoice(c)}>
                {c}
              </button>
            ))}
          </div>
          {choice === 'custom' && (
            <div className="mp-custom">
              <TitleSearch value={start} onChange={setStart} placeholder="Start article" />
              <TitleSearch value={target} onChange={setTarget} placeholder="Target article" />
            </div>
          )}
          <span className="spacer" />
          <button
            className="btn btn-light"
            disabled={busy !== null || (choice === 'custom' && (!start.trim() || !target.trim()))}
            onClick={() => void create('race', visibility, 'race')}
          >
            {busy === 'race' ? <span className="spinner" /> : <Icon name="flag" size={14} />} host a {visibility} room
          </button>
        </article>

        <article className="card-dark game-tile">
          <div className="game-tile-head">
            <span className="icon-tile lg" style={{ ['--tile' as string]: 'var(--t-cyan)' }}>
              <Icon name="link" size={26} />
            </span>
            <h2>join</h2>
          </div>
          <p className="muted">Got a code from a friend?</p>
          <input
            type="text"
            className="mp-code"
            placeholder="ABC123"
            value={joinCode}
            maxLength={8}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && joinByCode()}
          />
          <span className="spacer" />
          <button className="btn btn-light" onClick={joinByCode}>
            <Icon name="arrow-right" size={14} /> join room
          </button>
        </article>
      </section>

      <section className="home-section">
        <div className="home-section-head">
          <h2>public rooms</h2>
          <span className="muted">Open rooms, newest first.</span>
        </div>
        {!firebaseConfigured ? (
          <p className="muted">Public rooms need the online setup. Private rooms and invite links work without it.</p>
        ) : rooms === null ? (
          <span className="spinner" />
        ) : rooms.length === 0 ? (
          <p className="muted">No open rooms right now — host one above.</p>
        ) : (
          <ul className="recent-list">
            {rooms.map((r) => (
              <li key={r.code}>
                <button className="recent-row mp-room-row" onClick={() => go(r.code)} disabled={r.players >= r.maxPlayers}>
                  <span className="recent-route">
                    <strong>{r.name}</strong> <span className="muted small">hosted by {r.hostName}</span>
                  </span>
                  <span className="pill">{r.kind}</span>
                  <span className="small">{r.phase === 'racing' ? 'racing' : 'in lobby'}</span>
                  <span className="small">
                    {r.players}/{r.maxPlayers}
                  </span>
                  <span className="small mp-join">{r.players >= r.maxPlayers ? 'full' : 'join'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="muted small">
        Rooms run peer-to-peer between browsers. <Link to="/">Back to games</Link>
      </p>
    </div>
  );
}
