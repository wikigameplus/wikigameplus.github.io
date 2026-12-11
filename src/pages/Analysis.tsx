import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { getOrAnalyze } from '../lib/analysis/analyze';
import { enrichAnalysis } from '../lib/analysis/enrich';
import { db } from '../lib/db';
import { updateResultAnalysis } from '../lib/firebase/boards';
import type { Analysis, Game } from '../types';
import { CrowdPanel } from '../components/CrowdPanel';
import { ProgressBox, type Progress } from '../components/analysis/common';
import { DistanceChart } from '../components/analysis/DistanceChart';
import { MoveList } from '../components/analysis/MoveList';
import { OptimalPaths } from '../components/analysis/OptimalPaths';
import { PathGraph } from '../components/analysis/PathGraph';
import { PhaseCharts } from '../components/analysis/PhaseCharts';
import { ReadingBehaviour } from '../components/analysis/ReadingBehaviour';
import { Replay } from '../components/analysis/Replay';
import { ReportHeader } from '../components/analysis/ReportHeader';
import { TopicRibbon } from '../components/analysis/TopicRibbon';
import '../styles/analysis.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function Report({ gameId }: { gameId: string }) {
  /** undefined while loading, null when not found. */
  const [game, setGame] = useState<Game | null | undefined>(undefined);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [enrichProgress, setEnrichProgress] = useState<Progress | null>(null);
  const [enrichError, setEnrichError] = useState<string | null>(null);
  const [enrichAttempt, setEnrichAttempt] = useState(0);
  const [step, setStep] = useState(0);

  // Game → distance analysis.
  useEffect(() => {
    const ac = new AbortController();
    const { signal } = ac;
    setError(null);
    setProgress(null);
    void (async () => {
      try {
        const g = await db.games.get(gameId);
        if (signal.aborted) return;
        setGame(g ?? null);
        if (!g) return;
        const a = await getOrAnalyze(g, { signal, onProgress: (p) => !signal.aborted && setProgress(p) });
        if (signal.aborted) return;
        setAnalysis(a);
        void updateResultAnalysis(g, a);
      } catch (err) {
        if (!signal.aborted) setError(message(err));
      }
    })();
    return () => ac.abort();
  }, [gameId, attempt]);

  // Distance analysis → enrichment (similarity, hubs, topics, phases), stored with the analysis.
  useEffect(() => {
    if (!game || !analysis || analysis.enrichment) return;
    const ac = new AbortController();
    const { signal } = ac;
    setEnrichError(null);
    setEnrichProgress(null);
    enrichAnalysis(game, analysis, { signal, onProgress: (p) => !signal.aborted && setEnrichProgress(p) })
      .then(async (enrichment) => {
        const next: Analysis = { ...analysis, enrichment };
        await db.analyses.put(next);
        if (!signal.aborted) setAnalysis(next);
      })
      .catch((err: unknown) => {
        if (!signal.aborted) setEnrichError(message(err));
      });
    return () => ac.abort();
  }, [game, analysis, enrichAttempt]);

  const last = game ? game.path.length - 1 : 0;
  const onStep = useCallback((k: number) => setStep(Math.max(0, Math.min(last, k))), [last]);

  if (game === undefined) {
    return (
      <div className="page-narrow row">
        {error ? (
          <>
            <span className="error">Could not load the game: {error}</span>
            <button className="btn" onClick={() => setAttempt((a) => a + 1)}>
              Retry
            </button>
          </>
        ) : (
          <>
            <span className="spinner" /> Loading game…
          </>
        )}
      </div>
    );
  }

  if (game === null) {
    return (
      <div className="page-narrow">
        <div className="card stack">
          <h2>Game not found</h2>
          <p className="muted">This game is not in this browser’s history. It may have been played on another device or deleted.</p>
          <div>
            <Link className="btn btn-primary" to="/history">
              Go to History
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page an-page stack">
      <ReportHeader game={game} analysis={analysis} />

      {!analysis ? (
        <section className="card">
          {error ? (
            <div className="row">
              <span className="error">Analysis failed: {error}</span>
              <button className="btn" onClick={() => setAttempt((a) => a + 1)}>
                Retry
              </button>
            </div>
          ) : (
            <ProgressBox label="Analysing your game — measuring distances on live Wikipedia (10–60 s)" progress={progress} />
          )}
        </section>
      ) : null}

      <div className="an-main">
        <MoveList game={game} analysis={analysis} step={step} onStep={onStep} />
        <div className="an-side stack">
          {analysis ? <DistanceChart game={game} analysis={analysis} step={step} onStep={onStep} /> : null}
          <Replay game={game} analysis={analysis} step={step} onStep={onStep} />
        </div>
      </div>

      {analysis ? (
        <>
          <OptimalPaths game={game} analysis={analysis} step={step} onStep={onStep} />
          <PhaseCharts
            game={game}
            enrichment={analysis.enrichment}
            progress={enrichProgress}
            error={enrichError}
            onRetry={() => setEnrichAttempt((a) => a + 1)}
            step={step}
            onStep={onStep}
          />
          <TopicRibbon game={game} enrichment={analysis.enrichment} step={step} onStep={onStep} />
        </>
      ) : null}

      <ReadingBehaviour game={game} analysis={analysis} step={step} onStep={onStep} />

      {analysis ? <PathGraph game={game} analysis={analysis} onStep={onStep} /> : null}

      {game.boardId ? <CrowdPanel game={game} analysis={analysis} /> : null}
    </div>
  );
}

export function AnalysisPage() {
  const { gameId = '' } = useParams();
  return <Report key={gameId} gameId={gameId} />;
}
