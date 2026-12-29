export const AVATARS = [
  { name: 'Fox', emoji: '🦊', color: '#ff7a2f' },
  { name: 'Panda', emoji: '🐼', color: '#dfe6ff' },
  { name: 'Tiger', emoji: '🐯', color: '#fbbf24' },
  { name: 'Frog', emoji: '🐸', color: '#34d399' },
  { name: 'Cat', emoji: '🐱', color: '#f472b6' },
  { name: 'Owl', emoji: '🦉', color: '#a78bfa' },
  { name: 'Bear', emoji: '🐻', color: '#c08457' },
  { name: 'Bunny', emoji: '🐰', color: '#38bdf8' },
];

export const gameTheme = {
  lobby: '#8b5cf6',
  impostor: '#ff4d8d',
  clue: '#38bdf8',
  escape: '#2dd4bf',
  drift: '#f59e0b',
};

export function fmtTime(ms) {
  const total = Math.max(0, Math.ceil((ms || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
