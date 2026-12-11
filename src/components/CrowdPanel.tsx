import { useEffect, useMemo, useState } from 'react';
import { fetchBoardResults, cappedPath, hopsValid, optimalClicks, type BoardResult } from '../lib/firebase/boards';
import { firebaseConfigured } from '../lib/firebase/client';
import { Icon } from './Icon';
import { crowdStats, OTHER, type CrowdResult, type CrowdStats, type HistBin } from '../lib/firebase/crowd';
import { useAuth } from '../lib/firebase/useAuth';
import { formatDuration, formatPct } from '../lib/format';
import { normalizeTitle, wikiUrl } from '../lib/wiki/api';
import '../styles/daily.css';
import type { Analysis, Game } from '../types';
import { chartTheme, EChart, type EChartOption } from './EChart';

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; results: BoardResult[] };

/** Pages known to link straight to the target: from the analysis and the link lists the player saw. */
function goalLinkers(game: Game, analysis: Analysis | null): Set<string> {
  const target = game.puzzle.target;
  const out = new Set<string>();
  for (const p of Object.values(game.pages)) {
    if (p.links.some((l) => normalizeTitle(l.title.split('#')[0]) === target)) out.add(p.title);
  }
  if (analysis) {
    for (const m of analysis.moves) if (m.goal === target && m.targetWasLinked) out.add(m.from);
    analysis.dByStep.forEach((d, k) => {
      if (analysis.goals[k] === target && d.min === 1 && d.max === 1) out.add(game.path[k]);
    });
    for (const seg of analysis.optimal) {
      if (seg.goal === target && seg.path && seg.path.length >= 2) out.add(seg.path[seg.path.length - 2]);
    }
  }
  return out;
}

function histOption(bins: HistBin[], mine: number | null, xName: string): EChartOption {
  const t = chartTheme();
  return {
    grid: { left: 36, right: 12, top: 16, bottom: 36 },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: {
      type: 'category',
      name: xName,
      nameLocation: 'middle',
      nameGap: 24,
      data: bins.map((b) => b.label),
      axisLabel: { color: t.muted },
      axisLine: { lineStyle: { color: t.border } },
    },
    yAxis: { type: 'value', minInterval: 1, axisLabel: { color: t.muted }, splitLine: { lineStyle: { color: t.border } } },
    series: [
      {
        type: 'bar',
        name: 'Players',
        data: bins.map((b) => ({
          value: b.count,
          itemStyle: { color: mine !== null && mine >= b.min && mine < b.max ? t.accent : t.muted, borderRadius: [3, 3, 0, 0] },
        })),
      },
    ],
  };
}

function sankeyOption(stats: CrowdStats, target: string, myRoute: Set<string>): EChartOption {
  const t = chartTheme();
  const titleOf = (name: string) => name.slice(name.indexOf(':') + 1);
  return {
    tooltip: {
      trigger: 'item',
      formatter: (p: { dataType?: string; name: string; value: number; data: { source?: string; target?: string } }) =>
        p.dataType === 'edge'
          ? `${titleOf(p.data.source ?? '')} → ${titleOf(p.data.target ?? '')}: ${p.value}`
          : `${titleOf(p.name)}: ${p.value} player${p.value === 1 ? '' : 's'}`,
    },
    series: [
      {
        type: 'sankey',
        nodeAlign: 'left',
        nodeGap: 6,
        nodeWidth: 10,
        layoutIterations: 32,
        left: 8,
        right: 110,
        top: 8,
        bottom: 8,
        emphasis: { focus: 'adjacency' },
        label: { color: t.fg, fontSize: 11, formatter: (p: { name: string }) => titleOf(p.name) },
        lineStyle: { color: 'gradient', opacity: 0.3, curveness: 0.5 },
        data: stats.sankey.nodes.map((n) => ({
          name: n.name,
          value: n.value,
          depth: n.step,
          itemStyle: {
            color: n.title === target ? t.good : n.title === OTHER ? t.muted : myRoute.has(n.name) ? t.accent : t.series[1],
          },
        })),
        links: stats.sankey.links.map((l) => ({
          ...l,
          lineStyle: myRoute.has(l.source) && myRoute.has(l.target) ? { color: t.accent, opacity: 0.6 } : undefined,
        })),
      },
    ],
  };
}

export function CrowdPanel({ game, analysis }: { game: Game; analysis: Analysis | null }) {
  const { user } = useAuth();
  const boardId = game.boardId;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!firebaseConfigured || !boardId) return;
    let cancelled = false;
    setLoad({ state: 'loading' });
    fetchBoardResults(boardId)
      .then((results) => !cancelled && setLoad({ state: 'ready', results }))
      .catch((err: unknown) => {
        if (!cancelled) setLoad({ state: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [boardId, reload]);

  const uid = user?.uid ?? null;
  const results = load.state === 'ready' ? load.results : null;

  const view = useMemo(() => {
    if (!results) return null;
    const all: CrowdResult[] = [...results];
    // Our own result may not be on the server yet (just finished, offline): count it locally.
    const finished = game.status !== 'playing';
    const mineOnServer = uid !== null && results.some((r) => r.uid === uid);
    if (finished && !mineOnServer) {
      all.push({
        uid: uid ?? 'local',
        status: game.status === 'won' ? 'won' : game.status === 'lost' ? 'lost' : 'abandoned',
        clicks: game.moves.length,
        timeMs: game.activeMs,
        path: cappedPath(game.path),
        valid: hopsValid(game),
        accuracy: analysis?.accuracy ?? null,
        optimal: analysis ? optimalClicks(analysis) : null,
      });
    }
    const linkers = goalLinkers(game, analysis);
    const target = game.puzzle.target;
    const stats = crowdStats(all, {
      target,
      uid: finished ? (uid ?? 'local') : null,
      optimal: analysis ? optimalClicks(analysis) : null,
      linksToGoal: (title) => linkers.has(title),
    });
    const nodeNames = new Set(stats.sankey.nodes.map((n) => n.name));
    const end = game.path.indexOf(target);
    const route = end >= 0 ? game.path.slice(0, end + 1) : game.path;
    const myRoute = new Set(
      route.map((title, k) => (nodeNames.has(`${k}:${title}`) ? `${k}:${title}` : `${k}:${OTHER}`)),
    );
    const leaders = results
      .filter((r) => r.status === 'won')
      .sort((a, b) => a.clicks - b.clicks || a.timeMs - b.timeMs)
      .slice(0, 10);
    const perStep: number[] = [];
    for (const n of stats.sankey.nodes) perStep[n.step] = (perStep[n.step] ?? 0) + 1;
    const maxPerStep = Math.max(1, ...perStep.filter(Number.isFinite));
    const won = game.status === 'won';
    const charts = {
      clicks: histOption(stats.clickHist, won ? game.moves.length : null, 'clicks'),
      time: histOption(stats.timeHist, won ? game.activeMs : null, 'time'),
      sankey: sankeyOption(stats, target, myRoute),
    };
    return { stats, leaders, target, maxPerStep, charts };
  }, [results, game, analysis, uid]);

  if (!firebaseConfigured || !boardId) return null;

  if (load.state === 'loading') {
    return (
      <section className="card crowd">
        <h2>Crowd</h2>
        <div className="row muted">
          <span className="spinner" /> Loading everyone's results…
        </div>
      </section>
    );
  }
  if (load.state === 'error') {
    return (
      <section className="card crowd">
        <h2>Crowd</h2>
        <p className="error">Could not load the crowd results: {load.message}</p>
        <button className="btn" onClick={() => setReload((n) => n + 1)}>
          Retry
        </button>
      </section>
    );
  }
  if (!view || view.stats.players === 0) {
    return (
      <section className="card crowd">
        <h2>Crowd</h2>
        <p className="muted">No results on this board yet — you could be the first.</p>
      </section>
    );
  }

  const { stats, leaders, target, maxPerStep, charts } = view;
  const shortcut = stats.missedShortcuts[0];

  return (
    <section className="card crowd stack">
      <div className="row">
        <h2>Crowd</h2>
        <span className="spacer" />
        <button className="btn" onClick={() => setReload((n) => n + 1)} title="Reload results">
          <Icon name="refresh" size={14} /> Refresh
        </button>
      </div>

      <div className="crowd-stats">
        <div className="stat">
          <div className="value">{stats.players}</div>
          <div className="label">players</div>
        </div>
        <div className="stat">
          <div className="value">{formatPct(stats.winRate)}</div>
          <div className="label">reached the target</div>
        </div>
        <div className="stat">
          <div className="value">{stats.medianClicks ?? '—'}</div>
          <div className="label">median clicks</div>
        </div>
        <div className="stat">
          <div className="value">{stats.medianTimeMs === null ? '—' : formatDuration(stats.medianTimeMs)}</div>
          <div className="label">median time</div>
        </div>
        {stats.medianAccuracy !== null && (
          <div className="stat">
            <div className="value">{Math.round(stats.medianAccuracy)}%</div>
            <div className="label">median accuracy</div>
          </div>
        )}
        <div className="stat">
          <div className="value">{stats.optimal ?? '—'}</div>
          <div className="label">optimal clicks</div>
        </div>
        <div className="stat">
          <div className="value">{stats.difficulty === null ? '—' : `×${stats.difficulty.toFixed(2)}`}</div>
          <div className="label">difficulty (median / optimal)</div>
        </div>
      </div>

      {stats.me ? (
        <p className="crowd-me">
          You ranked <strong>#{stats.me.rank}</strong> of {stats.me.of} finishers — fewer clicks than{' '}
          <strong>{formatPct(stats.me.clicks)}</strong> and faster than <strong>{formatPct(stats.me.time)}</strong> of
          the others.
        </p>
      ) : (
        game.status !== 'playing' && <p className="crowd-me muted">You didn't reach the target, so you're not ranked.</p>
      )}

      {stats.finishers > 0 && (
        <div className="crowd-charts">
          <div>
            <h3>Clicks</h3>
            <EChart option={charts.clicks} height={200} />
          </div>
          <div>
            <h3>Time</h3>
            <EChart option={charts.time} height={200} />
          </div>
        </div>
      )}

      {stats.sankey.links.length > 0 && (
        <div>
          <h3>Popular routes</h3>
          <p className="muted small">
            Where players went after each click (top pages per step; your route in the accent color).
          </p>
          <EChart
            option={charts.sankey}
            height={Math.min(560, Math.max(260, 40 * maxPerStep))}
          />
        </div>
      )}

      <div className="crowd-columns">
        {stats.hubs.length > 0 && (
          <div>
            <h3>Most visited pages</h3>
            <ul className="crowd-list">
              {stats.hubs.map((h) => (
                <li key={h.title}>
                  <a href={wikiUrl(h.title)} target="_blank" rel="noreferrer">
                    {h.title}
                  </a>
                  <span className="crowd-bar" style={{ width: `${Math.round(h.share * 100)}%` }} />
                  <span className="muted small">
                    {formatPct(h.share)} of players · {formatPct(h.winRate)} won
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <h3>Most-missed shortcut</h3>
          {shortcut ? (
            <>
              <p>
                <a href={wikiUrl(shortcut.title)} target="_blank" rel="noreferrer">
                  {shortcut.title}
                </a>{' '}
                links straight to <strong>{target}</strong>, yet {shortcut.missed} of {shortcut.visited} player
                {shortcut.visited === 1 ? '' : 's'} who stood on it clicked elsewhere.
              </p>
              {stats.missedShortcuts.length > 1 && (
                <p className="muted small">
                  Also missed:{' '}
                  {stats.missedShortcuts
                    .slice(1, 4)
                    .map((m) => `${m.title} (${m.missed})`)
                    .join(', ')}
                </p>
              )}
            </>
          ) : (
            <p className="muted small">No missed one-click finishes found among the pages known to link to the target.</p>
          )}
        </div>
      </div>

      {leaders.length > 0 && (
        <div>
          <h3>Fastest finishers</h3>
          <ol className="crowd-leaders">
            {leaders.map((r) => (
              <li key={r.uid} className={r.uid === uid ? 'mine' : undefined}>
                <span className="crowd-name">{r.name}</span>
                <span>
                  {r.clicks} click{r.clicks === 1 ? '' : 's'}
                </span>
                <span className="muted">{formatDuration(r.timeMs)}</span>
                {r.accuracy !== null && <span className="muted">{Math.round(r.accuracy)}%</span>}
                {(!r.valid || r.flags.findUsed || r.flags.hidden) && (
                  <span
                    className="crowd-flag"
                    title={[
                      !r.valid && 'path failed the hop check',
                      r.flags.findUsed && 'used find-in-page',
                      r.flags.hidden && 'left the tab',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  >
                    <Icon name="alert" size={13} />
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {stats.invalid > 0 && (
        <p className="muted small">
          {stats.invalid} result{stats.invalid === 1 ? '' : 's'} failed the path check and {stats.invalid === 1 ? 'is' : 'are'}{' '}
          left out of routes and hubs.
        </p>
      )}
    </section>
  );
}
