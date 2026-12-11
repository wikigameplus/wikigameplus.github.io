const KEY = 'wikigameplus:name';

/** Display name for multiplayer, remembered on this device. */
export function loadPlayerName(fallback?: string | null): string {
  const saved = localStorage.getItem(KEY)?.trim();
  if (saved) return saved;
  return fallback?.trim() || `Player ${Math.floor(1000 + Math.random() * 9000)}`;
}

export function savePlayerName(name: string): string {
  const clean = name.trim().slice(0, 24) || loadPlayerName();
  localStorage.setItem(KEY, clean);
  return clean;
}
