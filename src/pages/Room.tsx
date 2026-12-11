import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Icon } from '../components/Icon';
import { RaceStandings } from '../components/RaceStandings';
import { useAuth } from '../lib/firebase/useAuth';
import { loadPlayerName } from '../lib/multiplayer/name';
import { normalizeCode, type RoomInfo } from '../lib/multiplayer/protocol';
import { generatePuzzle } from '../lib/puzzles';
import { decodePuzzle, encodePuzzle, type Difficulty } from '../lib/rules';
import type { GameMeta } from '../store/game';
import { useRoom } from '../store/room';
import '../styles/multiplayer.css';

const COUNTDOWN_MS = 3000;

function initOf(state: unknown): Omit<RoomInfo, 'hostId'> | undefined {
  if (!state || typeof state !== 'object' || !('init' in state) || !state.init || typeof state.init !== 'object') return undefined;
  return state.init as Omit<RoomInfo, 'hostId'>; // written by our own lobby page
}

export function Room() {
  const params = useParams();
  const code = normalizeCode(params.code ?? '');
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { room, racers, status, error, selfId } = useRoom();
  const enter = useRoom((s) => s.enter);
  const leave = useRoom((s) => s.leave);
  const updateRoom = useRoom((s) => s.updateRoom);
  const updateSelf = useRoom((s) => s.updateSelf);
  const host = useRoom((s) => s.isHost());
  const [countdown, setCountdown] = useState<number | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('easy');
  const [rerolling, setRerolling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [waitedLong, setWaitedLong] = useState(false);
  const launched = useRef(0);

  useEffect(() => {
    if (!code) return;
    void enter(code, loadPlayerName(user?.displayName), initOf(location.state));
    // location.state only seeds a brand-new room, so it is deliberately not a dependency.
  }, [code, enter]);

  useEffect(() => {
    if (room) return;
    const t = window.setTimeout(() => setWaitedLong(true), 12_000);
    return () => window.clearTimeout(t);
  }, [room]);

  const me = racers.find((r) => r.self);
  const puzzle = room ? decodePuzzle(room.seed) : null;
  const phase = room?.phase;
  const round = room?.round ?? 0;
  const seed = room?.seed;
  const myRound = me?.round;

  // A new round started: count down, then everyone races the same puzzle on their own clock.
  // Keyed on primitives so unrelated room updates (players joining, progress) don't restart it.
  useEffect(() => {
    if (phase !== 'racing' || !seed || myRound === undefined || myRound >= round || launched.current === round) return;
    const racePuzzle = decodePuzzle(seed);
    if (!racePuzzle) return;
    launched.current = round;
    const end = performance.now() + COUNTDOWN_MS;
    setCountdown(3);
    const tick = window.setInterval(() => {
      const left = end - performance.now();
      if (left > 0) {
        setCountdown(Math.ceil(left / 1000));
        return;
      }
      window.clearInterval(tick);
      setCountdown(null);
      updateSelf({ round, status: 'playing', clicks: 0, timeMs: 0, score: null, current: racePuzzle.start });
      const meta: GameMeta = { mode: 'race', roomId: code ?? undefined, round };
      navigate('/play', { state: { puzzle: racePuzzle, meta } });
    }, 100);
    return () => {
      window.clearInterval(tick);
      // Interrupted (e.g. StrictMode remount): allow this round's countdown to start again.
      if (launched.current === round) launched.current = 0;
      setCountdown(null);
    };
  }, [phase, round, seed, myRound, updateSelf, navigate, code]);

  if (!code) {
    return (
      <div className="page-narrow">
        <p className="error">That room code doesn’t look right.</p>
        <Link className="btn" to="/multiplayer">Back to multiplayer</Link>
      </div>
    );
  }

  const inviteUrl = `${window.location.origin}/room/${code}`;
  const online = racers.filter((r) => r.online);
  const canStart = host && room?.phase === 'lobby' && online.length >= 2;

  const reroll = async () => {
    if (!room) return;
    setRerolling(true);
    try {
      const p = await generatePuzzle(difficulty);
      updateRoom({ seed: encodePuzzle(p), difficulty });
    } finally {
      setRerolling(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const exit = async () => {
    await leave();
    navigate('/multiplayer');
  };

  return (
    <div className="page mp-room">
      {countdown !== null && (
        <div className="mp-countdown" role="status">
          <span>{countdown}</span>
          <p>{puzzle?.start} → {puzzle?.target}</p>
        </div>
      )}

      <header className="card-dark mp-room-head">
        <div className="row">
          <span className="pill">{room?.kind ?? '…'}</span>
          <span className="pill">{room?.visibility ?? '…'}</span>
          <span className="spacer" />
          <button className="btn btn-ghost-light" onClick={() => void exit()}>
            leave room
          </button>
        </div>
        <h1 className="mp-room-title">{room?.name ?? `room ${code}`}</h1>
        <div className="row mp-invite">
          <span className="mp-code-big" aria-label="Room code">
            {code}
          </span>
          <button className="btn btn-light" onClick={() => void copy()}>
            <Icon name={copied ? 'check' : 'link'} size={14} /> {copied ? 'link copied' : 'copy invite link'}
          </button>
        </div>
        {puzzle && (
          <p className="mp-puzzle">
            <span>{puzzle.start}</span> <Icon name="arrow-right" size={18} /> <span className="daily-hero-target">{puzzle.target}</span>
            <span className="pill">{room?.difficulty}</span>
          </p>
        )}
      </header>

      {status === 'connecting' && (
        <p className="row muted">
          <span className="spinner" /> Connecting to the room…
        </p>
      )}
      {(status === 'error' || status === 'full' || error) && <p className="error">{error ?? 'Could not join the room.'}</p>}
      {status === 'connected' && !room && (
        <p className="muted">
          {waitedLong
            ? 'Nobody is answering in this room. It may have closed — or the host is still connecting.'
            : 'Waiting for the host…'}
        </p>
      )}

      {room && (
        <div className="mp-room-grid">
          <section className="card stack">
            <h2>players {online.length}/{room.maxPlayers}</h2>
            <ul className="mp-players">
              {racers
                .slice()
                .sort((a, b) => a.joinedAt - b.joinedAt)
                .map((r) => (
                  <li key={r.id} className={r.online ? undefined : 'offline'}>
                    <span className={`race-dot status-${r.online ? r.status : 'offline'}`} />
                    <strong>{r.name}</strong>
                    {r.self && <span className="muted">(you)</span>}
                    {r.id === (room.hostId) && <span className="pill">host</span>}
                    <span className="spacer" />
                    <span className="muted small">{r.online ? (r.round === room.round && r.status !== 'lobby' ? r.status : 'ready') : 'offline'}</span>
                  </li>
                ))}
            </ul>
            {host ? (
              <div className="stack mp-host">
                <div className="row">
                  <div className="segmented light" role="radiogroup" aria-label="Difficulty">
                    {(['easy', 'medium', 'hard'] as const).map((d) => (
                      <button key={d} type="button" role="radio" aria-checked={difficulty === d} className={difficulty === d ? 'active' : undefined} onClick={() => setDifficulty(d)}>
                        {d}
                      </button>
                    ))}
                  </div>
                  <button className="btn" disabled={rerolling || room.phase !== 'lobby'} onClick={() => void reroll()}>
                    {rerolling ? <span className="spinner" /> : <Icon name="dice" size={14} />} new pair
                  </button>
                </div>
                <span className="rainbow-ring daily-cta-ring">
                  <button className="btn btn-primary btn-lg" disabled={!canStart} onClick={() => updateRoom({ phase: 'racing', round: room.round + 1 })}>
                    <Icon name="play" size={16} /> start {room.round ? 'next round' : 'the race'}
                  </button>
                </span>
                {online.length < 2 && <p className="muted small">Waiting for at least one more player. Share the code or link.</p>}
              </div>
            ) : (
              <p className="muted">{room.phase === 'racing' ? 'A round is running.' : 'Waiting for the host to start.'}</p>
            )}
          </section>

          <section className="card stack">
            <h2>{room.round ? `round ${room.round}` : 'results'}</h2>
            {room.round ? (
              <RaceStandings racers={racers} round={room.round} />
            ) : (
              <p className="muted small">Results appear here after each round.</p>
            )}
          </section>
        </div>
      )}
      {selfId === null && status === 'idle' && <p className="muted">Not connected.</p>}
    </div>
  );
}
