# WikiGame+ — Plan

## 1. The game

**Wikiracing** (Wiki Game, Wikipedia Speedrun, Wikispeedia): start on one Wikipedia article and reach a target article by clicking only internal links inside article bodies. No search box, no URL editing.
Classic scoring variants:
- **Speed** — fastest time wins.
- **Clicks** — fewest clicks wins.

Well-known variants: no Back button, no Ctrl+F, "Getting to Philosophy" (always click the first body link), banned pages (e.g. no country articles), fixed click budget ("6 degrees"), checkpoints.

Research basis for the analysis side: West & Leskovec, *Human Wayfinding in Information Networks* (Wikispeedia dataset, 2012). Their key finding: good human paths first **zoom out** to high-degree hub articles, then **home in** with rising semantic similarity to the target. We measure exactly that.

## 2. Product scope

### 2.1 Modes

| Mode | Description |
|---|---|
| **Standard** | Random start → target, both filtered to "reasonable" articles (pageview floor, no lists/disambiguation/stubs). Timer + click counter. Back allowed (counts as a click). |
| **Daily** | Same seeded pair for everyone, one scored attempt per day, then full analysis + crowd comparison. Shareable result card (Wordle-style emoji row: 🟩 closer, 🟨 same distance, 🟥 farther, 🎯 target). Streaks. |
| **Challenges** | Curated presets with fixed rules (list below). Some rotate weekly. |
| **Custom** | Choose start/target (autocomplete) or random, and toggle every rule. Generates a shareable seed URL. |

### 2.2 Challenge presets
- **No Return** — Back button disabled.
- **Blind Search** — in-page find disabled (app-level; browser Ctrl+F is intercepted where possible, else detected and flagged).
- **Click Budget** — reach target in ≤ N clicks (N = optimal + slack).
- **Speedrun** — time only.
- **Time Attack** — chain as many targets as possible in 5 minutes.
- **Checkpoints** — visit A, then B, then reach C.
- **Forbidden** — banned articles/categories (countries, years, "United States", etc.).
- **Getting to Philosophy** — forced first-link rule; puzzle is predicting/handling loops.
- **Lead Only** — only links in the lead section (before first heading) are clickable.
- **Mystery Target** — target hidden; hot/cold feedback per click from distance/semantic signals.
- **Category Target** — reach *any* article in a category (e.g. "any mammal").
- **Exactly Six** — land on target on exactly click 6.

### 2.3 Custom rule toggles
Back allowed · find-in-page allowed · time limit · click limit · banned titles/categories · link regions allowed (lead / body / infobox / navboxes / "See also") · language wiki · show/hide target summary · hints on/off · ranked/unranked.

## 3. Analysis (core feature)

All analysis rests on one quantity: **d(p)** = shortest link-distance from page *p* to the target. With d known for every page the player saw and every link on those pages, every move can be graded.

### 3.1 Telemetry captured per move
`from`, `to`, timestamp, dwell time, time-to-first-scroll, max scroll depth, clicked link's section, its vertical position (% of article), its index among body links, anchor text vs. resolved title, link region (lead/body/infobox/navbox/see-also), via-Back flag, find-in-page used, tab hidden (visibilitychange), redirect resolved.

### 3.2 Per-game report
1. **Move annotation (chess-style)** — each click classified from Δd and the best available option on that page:
   - **Best**: d dropped by 1 and was the best available.
   - **Good**: d dropped.
   - **Inaccuracy**: d unchanged.
   - **Mistake**: d rose by 1.
   - **Blunder**: d rose ≥ 2, or a dead end / loop.
   - **Missed win**: the target, or a d = 1 page, was linked on the page and the player didn't take it.
   - **Accuracy %** per game: a weighted average of the move grades.
2. **Distance-to-target chart** — d per step (the "temperature curve"), with the optimal line overlaid.
3. **Semantic similarity chart** — embedding cosine(page, target) per step; together with the hub-degree chart it detects the **zoom-out → home-in** phases and where the pivot happened.
4. **Hub chart** — out-degree / in-degree / pageviews per step (did you climb to a hub, and when did you leave it?).
5. **Optimal path(s)** — the shortest path from the start, how many shortest paths exist, and the shortest path *from each page you were on* ("from here you were 2 away").
6. **Better alternatives per step** — the top-k links on that page with lower d, shown with where they sat in the article (section + position) so the player learns *where to look*.
7. **Reading behaviour** — dwell time per page, scroll depth, where clicks came from (lead vs. body vs. infobox vs. navbox), hesitation (long dwell + bad move).
8. **Path graph** — interactive graph of your path, the optimal path, and the d = 1 neighbours of each visited page.
9. **Topic drift** — top-level topic per page (Wikidata instance-of / category roots), shown as a ribbon/Sankey from start topic to target topic.
10. **Replay** — step through the game with the article snapshot and the clicked link highlighted.

### 3.3 Crowd analysis (daily + shared seeds)
- Distribution of clicks / time / accuracy; your percentile.
- **Crowd Sankey** — most common routes, the popular hubs, where people got stuck.
- "Most-missed shortcut" of the day.
- Puzzle difficulty, measured (median clicks / optimal) vs. predicted.

### 3.4 Long-term player profile
- Rating (Glicko-2 against puzzle difficulty), trends of accuracy, clicks over optimal, and seconds per click.
- Favourite hubs and how effective they are for you.
- Strength/weakness by target topic (e.g. strong on geography, weak on biology).
- Click-origin heatmap over a normalized article layout.
- Habits: Back usage, average zoom-out depth, pivot timing, missed-win rate.
- Personal records per mode.

### 3.5 Puzzle difficulty model (used for generation + rating)
Features: optimal d, number of shortest paths, target in-degree, target pageviews, start out-degree, topic distance. Starts as a hand-tuned formula; recalibrated from real results once data exists.

## 4. Architecture

```mermaid
flowchart LR
  UI[React SPA on GitHub Pages] -->|article HTML, links| WP[(Wikipedia Action API)]
  UI --> AE[Analysis engine]
  AE -->|distances| GP{GraphProvider}
  GP --> LIVE[Live API provider]
  GP -.M6.-> GS[Graph service on HF Spaces]
  AE --> EMB[Embedding Web Worker]
  UI -->|auth, results, crowd stats| FB[(Firebase Auth + Firestore)]
  UI --> IDB[(IndexedDB: local history, caches)]
```

### 4.1 Frontend
- Vite + React + TypeScript, Zustand for state, React Router.
- Article rendering: Action API `action=parse` (stable, CORS via `origin=*`), sanitized with DOMPurify. Links are rewritten to in-app navigation; external, red, and file links are disabled; redirects are resolved; edit links and references are stripped. Rule enforcement (allowed link regions, banned pages, first-N links) happens at render time.
- Charts and graphs: ECharts (line, bar, Sankey, force graph) — one library. Replay uses stored revision IDs (`oldid`) so snapshots stay faithful.
- Local history in IndexedDB (Dexie), so single player works without Firebase.
- Embeddings: transformers.js (all-MiniLM-L6-v2) in a Web Worker over article lead extracts, cached per title.

### 4.2 Distance engine — the key decision
`GraphProvider` interface: `distanceToTarget(target) → Map<title, d>` (bounded), `shortestPaths(a, b)`, `degree(title)`.

- **Tier A — Live API (MVP, no infra):**
  - Reverse BFS from the target via `list=backlinks` gives layer 1 exactly.
  - For any visited page, its outlinks are already known from the rendered HTML, so d ≤ 2 is exact for every link on every page the player saw.
  - d ≥ 3 comes from a bounded bidirectional BFS (Action API, 50 titles per request, `origin=*`, `Api-User-Agent` header, IndexedDB cache).
  - Weakness: popular targets have huge backlink sets, so this is slow/approximate beyond depth 2.
- **Tier B — Graph service (the real thing for analysis):**
  - Built from enwiki `page`, `redirect`, `linktarget`, and `pagelinks` dumps into a compact CSR adjacency (both directions, redirects collapsed, namespace 0 only).
  - One reverse BFS from the target over the in-memory graph gives *exact* d for every article in ~1 s, which makes every annotation exact.
  - Hosting: Firebase's free tier can't hold a multi-GB graph. Free option: a Hugging Face Space (free CPU tier has 16 GB RAM; sleeps when idle), graph files rebuilt monthly by a GitHub Action.
  - Caveat: `pagelinks` includes navbox/template links, so the clickable set is reconciled with the rendered HTML (a link counts only if it was actually on the page).

Plan: ship Tier A behind the interface, then build Tier B (M6) and switch daily/ranked analysis to it.

### 4.3 Backend — Firebase (free Spark plan)
- **Auth**: anonymous sign-in by default, upgrade to Google account (linked, keeps history).
- **Firestore**:
  - `boards/{boardId}/results/{uid}` — one immutable result per user per board. `boardId` = `daily-YYYY-MM-DD` or `seed-<hash>` for shared custom puzzles.
  - `users/{uid}` profile and `users/{uid}/games/{gameId}` synced history.
  - `rooms/{code}` — listing of public multiplayer rooms only (name, kind, players, heartbeat). The rooms themselves run peer-to-peer.
- **Multiplayer (Trystero, WebRTC over public Nostr relays)**: each room is a P2P mesh joined with its 6-character code (also the encryption password). A host-written shared room state (phase, round, puzzle seed) plus one self-written state per player (status, clicks, current page, time, score) drive the lobby, countdown, live opponent bar and standings. The earliest-joined online player takes over if the host leaves. Private rooms never touch Firestore.
- **No Cloud Functions** (they need the paid Blaze plan). Consequences:
  - Daily puzzle is generated deterministically from the date (seeded RNG over a bundled pool of well-known articles, weekday difficulty bands), so every client computes the same pair with no server.
  - Path validation runs client-side (every hop is checked against the recorded outlinks of the previous page); security rules enforce auth, one write per user per board, immutability, and field shapes. Flags (tab hidden, find used) are stored with the result. Cheating is not prevented, only made visible.
  - Crowd stats are computed in the browser from the board's results (capped query).

### 4.4 Data model (core)
- `Puzzle { id, start, target(s), rules, seed, difficulty, optimalD, pathCount }`
- `Ruleset { back, find, timeLimit, clickLimit, banned[], regions[], forcedFirstLink, checkpoints[], lang }`
- `Game { id, puzzleId, mode, startedAt, endedAt, status, moves[] }`
- `Move { idx, from, to, revId, t, dwellMs, scrollMax, linkRegion, linkSection, linkPosPct, linkIndex, anchorText, viaBack, findUsed, hidden }`
- `Analysis { gameId, dByStep[], grades[], alternatives[][], simByStep[], degreeByStep[], phases, accuracy, provider: 'live'|'graph' }`

## 5. Milestones

| # | Milestone | Deliverable |
|---|---|---|
| M1 | Core player | Article renderer, link interception, timer/clicks, win detection, Standard mode, local history |
| M2 | Rules engine + Custom | All toggles, seed URLs, challenge presets on the same engine |
| M3 | Analysis v1 (Tier A) | Telemetry, d-per-step, move annotation, accuracy, alternatives, replay, path graph |
| M4 | Analysis v2 | Embeddings, zoom-out/home-in phase detection, topic drift, reading behaviour |
| M5 | Backend + Daily | Deterministic daily, result submission, client path validation, crowd stats/Sankey, share card, streaks, accounts |
| M6 | Graph service (Tier B) | Dump pipeline, exact distances, difficulty model, switch ranked analysis over |
| M7 | Profile | Rating, trends, topic strengths, habits, records |
| M8 | Polish | Mobile layout, Time Attack / Mystery / Category modes |
| M9 | Live races (done) | 1v1 duels (quick match / invite) and room races up to 10, public or private, countdown start, live opponent progress, round standings by each player's own active time |

## 6. Risks
- **Wikipedia API etiquette / rate limits** — caching, batching, `Api-User-Agent`; Tier B removes most of the analysis traffic.
- **Link-set mismatch** between rendered HTML and `pagelinks` — reconcile at analysis time, store `revId`.
- **Article drift** — puzzles can break when links are removed; the daily generator re-validates on the day.
- **Cheating** in ranked/daily can't be prevented without a server — client path validation plus flags, no hard guarantees.
- **Tier B cost** — RAM and a monthly rebuild; English-only at first.
- **P2P reachability** — rooms use STUN only (no free TURN relay), so a few strict corporate/mobile NATs can't connect; the room page reports relay/peer failures.

## 7. Decisions
1. Backend: Firebase Auth + Firestore (free Spark plan); hosting on GitHub Pages (`wikigameplus.github.io`, deployed by GitHub Actions).
2. Tier B graph service: yes, on a free host (Hugging Face Space), M6.
3. Accounts: yes — anonymous first, Google upgrade.
4. Languages: English only for now.
5. Multiplayer: yes — Trystero P2P rooms, Firestore only for the public room directory.
