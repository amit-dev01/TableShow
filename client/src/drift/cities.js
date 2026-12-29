// Regional city palettes, lighting moods, and invented signage (Prompt 36).
// Kolkata is the primary look-dev benchmark (matching the PDF's warm rainy-night aesthetic).

export const CITIES = {
  kolkata: {
    id: 'kolkata',
    name: 'Kolkata',
    skyTop: '#070b18',
    skyHorizon: '#162038',
    fogColor: '#12192d',
    roadBase: '#202227',
    roadRoughness: 0.88,
    curbA: '#d49d2a',
    curbB: '#1d1f24',
    sidewalk: '#383430',
    buildingPalette: ['#7c3e2e', '#9b6f3d', '#3e5e5a', '#6d4b3e', '#4f5d73', '#8a5242'],
    trimColor: '#2c231f',
    windowGlow: '#ffb464',
    accentNeon: ['#ff9447', '#35d1b7', '#ff6148'],
    lampColor: '#FFA055',
    lampHeight: 6.8,
    lampSpacing: 22,
    hasTramRails: true,
    signs: ['BALLYGUNGE TEA', 'PARK BOOK HOUSE', 'CHOWRINGHEE MOTORS', 'HOOGHLY CHAI', 'LOTUS ELECTRONICS', 'MAIDAN BAKERY', 'DELTA OPTICS', 'SUNDAR TAILORS'],
    grade: { shadows: '#0d222c', highlights: '#ffdcb4', saturation: 1.12 },
    envIntensity: 0.16,
  },
  tokyo: {
    id: 'tokyo',
    name: 'Tokyo',
    skyTop: '#040611',
    skyHorizon: '#141633',
    fogColor: '#0e1129',
    roadBase: '#181a21',
    roadRoughness: 0.84,
    curbA: '#f43f5e',
    curbB: '#141720',
    sidewalk: '#2a2e38',
    buildingPalette: ['#242938', '#2d243a', '#1e2c3a', '#30343f', '#252635', '#342c3c'],
    trimColor: '#171922',
    windowGlow: '#82d8ff',
    accentNeon: ['#38bdf8', '#f43f5e', '#a78bfa'],
    lampColor: '#CBE3FF',
    lampHeight: 7.4,
    lampSpacing: 20,
    hasTramRails: false,
    signs: ['SHIBUYA DRIFT', 'KURO RAMEN', 'MIDNIGHT ARCADE', 'AOI MOTORS', 'NEON MART', 'TURBO COFFEE', 'SAKURA TECH', 'WANGAN GARAGE'],
    grade: { shadows: '#081a2d', highlights: '#ffe0f2', saturation: 1.18 },
    envIntensity: 0.14,
  },
  london: {
    id: 'london',
    name: 'London',
    skyTop: '#060c14',
    skyHorizon: '#152534',
    fogColor: '#111e2b',
    roadBase: '#23262c',
    roadRoughness: 0.86,
    curbA: '#c2c8d2',
    curbB: '#1f252c',
    sidewalk: '#3c4047',
    buildingPalette: ['#523930', '#4d4642', '#5f4338', '#3e4249', '#61544b', '#3a3f46'],
    trimColor: '#25282e',
    windowGlow: '#ffd28e',
    accentNeon: ['#e11d48', '#2dd4bf', '#fbbf24'],
    lampColor: '#FFBA70',
    lampHeight: 6.4,
    lampSpacing: 21,
    hasTramRails: false,
    signs: ['THAMES PUB', 'VICTORIA BOOKS', 'BRIDGE COFFEE', 'SOVEREIGN CABS', 'EMBANKMENT', 'CITY CHEMIST', 'BELGRAVE TAILOR', 'CROWN BAKERY'],
    grade: { shadows: '#0d232b', highlights: '#f6d6b0', saturation: 1.08 },
    envIntensity: 0.15,
  },
};

export const CAR_COLORS = [
  '#f59e0b', // Taxi amber (hero Kolkata vibe)
  '#ef4444', // Crimson GT
  '#38bdf8', // Electric cyan
  '#10b981', // Emerald coupe
  '#a78bfa', // Ultraviolet
  '#f472b6', // Sakura pink
  '#f97316', // Sunset orange
  '#e2e8f0', // Pearl silver
];

export function getCityConfig(cityId = 'kolkata') {
  return CITIES[cityId] || CITIES.kolkata;
}
