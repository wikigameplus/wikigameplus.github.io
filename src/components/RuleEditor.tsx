import { useId, useState } from 'react';
import { REGION_LABELS } from '../lib/rules';
import { Icon } from './Icon';
import { normalizeTitle } from '../lib/wiki/api';
import { ALL_REGIONS, type LinkRegion, type Ruleset } from '../types';
import { TitleSearch } from './TitleSearch';
import '../styles/pages.css';

export interface RuleEditorProps {
  rules: Ruleset;
  onChange: (rules: Ruleset) => void;
}

/** Controlled editor for every field of a Ruleset. */
export function RuleEditor({ rules, onChange }: RuleEditorProps) {
  const set = <K extends keyof Ruleset>(key: K, value: Ruleset[K]) => onChange({ ...rules, [key]: value });
  const id = useId();

  const toggleRegion = (region: LinkRegion, on: boolean) => {
    const next = new Set(rules.regions);
    if (on) next.add(region);
    else next.delete(region);
    set('regions', ALL_REGIONS.filter((r) => next.has(r)));
  };

  return (
    <div className="rule-editor">
      <fieldset>
        <legend>Tools</legend>
        <Toggle label="Back button allowed" hint="Return to the previous article." checked={rules.back} onChange={(v) => set('back', v)} />
        <Toggle label="Find-in-page allowed" hint="Ctrl+F / in-game search." checked={rules.find} onChange={(v) => set('find', v)} />
        <Toggle
          label="Show target summary"
          hint="Display the target's description and lead while playing."
          checked={rules.showTargetSummary}
          onChange={(v) => set('showTargetSummary', v)}
        />
        <Toggle label="Warm/cold hints" hint="Live indicator of whether you got closer." checked={rules.hints} onChange={(v) => set('hints', v)} />
      </fieldset>

      <fieldset>
        <legend>Limits</legend>
        <div className="rule-numbers">
          <NumberField
            id={`${id}-time`}
            label="Time limit (min)"
            value={rules.timeLimitSec === null ? null : rules.timeLimitSec / 60}
            step={0.5}
            integer={false}
            onChange={(min) => set('timeLimitSec', min === null ? null : Math.max(1, Math.round(min * 60)))}
          />
          <NumberField id={`${id}-clicks`} label="Click limit" value={rules.clickLimit} onChange={(v) => set('clickLimit', v)} />
          <NumberField
            id={`${id}-exact`}
            label="Exact clicks"
            hint="Target only counts on exactly this click."
            value={rules.exactClicks}
            onChange={(v) => set('exactClicks', v)}
          />
          <NumberField
            id={`${id}-first`}
            label="First N links"
            hint="Only the first N body links per page are clickable."
            value={rules.firstLinks}
            onChange={(v) => set('firstLinks', v)}
          />
        </div>
        <p className="muted small">Leave a field empty for no limit.</p>
      </fieldset>

      <fieldset>
        <legend>Allowed link regions</legend>
        <div className="region-grid">
          {ALL_REGIONS.map((r) => (
            <label key={r} className="check">
              <input type="checkbox" checked={rules.regions.includes(r)} onChange={(e) => toggleRegion(r, e.target.checked)} />
              {REGION_LABELS[r]}
            </label>
          ))}
        </div>
        <div className="row small">
          <button type="button" className="link-btn" onClick={() => set('regions', [...ALL_REGIONS])}>
            All
          </button>
          <button type="button" className="link-btn" onClick={() => set('regions', ['lead', 'body'])}>
            Prose only
          </button>
        </div>
      </fieldset>

      <fieldset>
        <legend>Checkpoints</legend>
        <p className="muted small">Must be visited in this order before the target counts.</p>
        <TitleChips
          items={rules.checkpoints}
          ordered
          placeholder="Add a checkpoint article…"
          onChange={(v) => set('checkpoints', v)}
        />
      </fieldset>

      <fieldset>
        <legend>Forbidden</legend>
        <label className="field-label" htmlFor={`${id}-banned`}>
          Articles
        </label>
        <TitleChips
          inputId={`${id}-banned`}
          items={rules.bannedTitles}
          placeholder="Forbid an article…"
          onChange={(v) => set('bannedTitles', v)}
        />
        <label className="field-label" htmlFor={`${id}-cats`}>
          Categories
        </label>
        <CategoryChips inputId={`${id}-cats`} items={rules.bannedCategories} onChange={(v) => set('bannedCategories', v)} />
        <p className="muted small">Landing on an article in a forbidden category ends the run (exact category name, e.g. "Living people").</p>
      </fieldset>
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="muted small block">{hint}</span>}
      </span>
    </label>
  );
}

const formatNum = (v: number | null) => (v === null ? '' : String(Math.round(v * 100) / 100));

/** Optional positive number; keeps the typed text locally so partial input ("0.", "") is not clobbered. */
function NumberField({
  id,
  label,
  hint,
  value,
  onChange,
  step = 1,
  integer = true,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number | null;
  onChange: (v: number | null) => void;
  step?: number;
  integer?: boolean;
}) {
  const [draft, setDraft] = useState(formatNum(value));
  const parse = (s: string): number | null => {
    const n = Number(s);
    if (s.trim() === '' || !Number.isFinite(n) || n <= 0) return null;
    return integer ? Math.max(1, Math.round(n)) : n;
  };
  // Resync when the value changes from outside (e.g. loading a seed).
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (parse(draft) !== value) setDraft(formatNum(value));
  }
  return (
    <div className="number-field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode={integer ? 'numeric' : 'decimal'}
        min={integer ? 1 : step}
        step={step}
        placeholder="—"
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          onChange(parse(e.target.value));
        }}
        onBlur={() => setDraft(formatNum(value))}
      />
      {hint && <span className="muted small">{hint}</span>}
    </div>
  );
}

/** Article titles as removable chips, optionally ordered (move up/down). */
export function TitleChips({
  items,
  onChange,
  placeholder,
  ordered = false,
  inputId,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  ordered?: boolean;
  inputId?: string;
}) {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    const title = normalizeTitle(raw);
    setDraft('');
    if (!title || items.some((t) => t.toLowerCase() === title.toLowerCase())) return;
    onChange([...items, title]);
  };
  const move = (from: number, to: number) => {
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  };
  return (
    <div className="chips-editor">
      {items.length > 0 && (
        <ol className={`chips${ordered ? ' ordered' : ''}`}>
          {items.map((t, i) => (
            <li key={t} className="chip">
              {ordered && <span className="chip-n">{i + 1}</span>}
              <span className="chip-text">{t}</span>
              {ordered && (
                <>
                  <button type="button" aria-label={`Move ${t} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                    <Icon name="arrow-up" size={14} />
                  </button>
                  <button type="button" aria-label={`Move ${t} down`} disabled={i === items.length - 1} onClick={() => move(i, i + 1)}>
                    <Icon name="arrow-down" size={14} />
                  </button>
                </>
              )}
              <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ol>
      )}
      <TitleSearch id={inputId} value={draft} onChange={setDraft} onSelect={add} placeholder={placeholder} />
    </div>
  );
}

function CategoryChips({ items, onChange, inputId }: { items: string[]; onChange: (items: string[]) => void; inputId: string }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const name = normalizeTitle(draft.replace(/^\s*category\s*:/i, ''));
    setDraft('');
    if (!name || items.some((c) => c.toLowerCase() === name.toLowerCase())) return;
    onChange([...items, name]);
  };
  return (
    <div className="chips-editor">
      {items.length > 0 && (
        <ul className="chips">
          {items.map((c, i) => (
            <li key={c} className="chip">
              <span className="chip-text">{c}</span>
              <button type="button" aria-label={`Remove ${c}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row nowrap">
        <input
          id={inputId}
          type="text"
          className="grow"
          value={draft}
          placeholder="Category name…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn" disabled={!draft.trim()} onClick={add}>
          Add
        </button>
      </div>
    </div>
  );
}
