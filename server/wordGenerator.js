import { GoogleGenAI } from '@google/genai';
import FALLBACK_WORDS, { CATEGORIES } from './words.js';

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const BATCH_SIZE = 10;
const LOW_WATER = 4;
const RECENT_LIMIT = 60;
const REFILL_COOLDOWN_MS = 30000;
const ERROR_BACKOFF_MS = 60000;
const REQUEST_TIMEOUT_MS = 25000;
const HOUR_MS = 60 * 60 * 1000;

const DEFINITION_RE = /\b(is a|are a|that is|which is|where people|person who|animal that|place where|used to|something that)\b/i;

const categoryMap = new Map(CATEGORIES.map((c) => [c.toLowerCase(), c]));
const callTimestamps = [];

let cachedClient = null;
let cachedKey = '';

function getClient() {
  const key = process.env.GEMINI_API_KEY || '';
  if (!key) return null;
  if (!cachedClient || cachedKey !== key) {
    cachedClient = new GoogleGenAI({ apiKey: key });
    cachedKey = key;
  }
  return cachedClient;
}

function canSpendQuota() {
  const maxPerHour = Number(process.env.AI_MAX_CALLS_PER_HOUR) || 60;
  const cutoff = Date.now() - HOUR_MS;
  while (callTimestamps.length && callTimestamps[0] < cutoff) callTimestamps.shift();
  return callTimestamps.length < maxPerHour;
}

function noteQuotaCall() {
  callTimestamps.push(Date.now());
}

const norm = (v) => String(v || '').trim().replace(/\s+/g, ' ');
const lower = (v) => norm(v).toLowerCase();

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'to', 'and', 'or', 'at', 'by', 'for']);

/** Return true if player-entered text reveals the secret word, a component word, or an obvious inflection. */
export function textContainsSecretWord(text, word) {
  const tl = lower(text);
  const wl = lower(word);
  if (!wl || !tl) return false;
  if (wl.length >= 3 && tl.includes(wl)) return true;
  if (wl.length < 3 && new RegExp(`\\b${escapeRegExp(wl)}\\b`, 'i').test(tl)) return true;

  const rawWTokens = wl.split(/[^a-z0-9]+/).filter(Boolean);
  const wTokens = rawWTokens.length > 1 ? rawWTokens.filter((t) => !STOP_WORDS.has(t)) : rawWTokens;
  const hTokens = tl.split(/[^a-z0-9]+/).filter(Boolean);

  for (const wt of wTokens) {
    for (const ht of hTokens) {
      if (ht === wt) return true;
      if (
        Math.min(ht.length, wt.length) >= 3 &&
        (ht === wt + 's' || wt === ht + 's' || ht === wt + 'es' || wt === ht + 'es')
      ) {
        return true;
      }
      if (wt.length >= 4 && ht.length >= 4 && Math.abs(ht.length - wt.length) <= 3) {
        if (ht.startsWith(wt) || wt.startsWith(ht)) return true;
      }
    }
  }
  return false;
}

export function hasStemLeak(word, hint) {
  const wl = lower(word);
  const hl = lower(hint);
  if (!wl || !hl) return true;
  if (wl.length >= 3 && hl.includes(wl)) return true;
  if (hl.length >= 3 && wl.includes(hl)) return true;

  const wTokens = wl.split(/[^a-z0-9]+/).filter(Boolean);
  const hTokens = hl.split(/[^a-z0-9]+/).filter(Boolean);
  for (const wt of wTokens) {
    for (const ht of hTokens) {
      if (wt === ht) return true;
      if (wt.length >= 4 && ht.length >= 4) {
        if (wt.includes(ht) || ht.includes(wt)) return true;
        if (wt.length >= 5 && ht.length >= 5 && wt.slice(0, 4) === ht.slice(0, 4)) return true;
      }
    }
  }
  return false;
}

export function validateCard(raw, recentSet = new Set()) {
  if (!raw || typeof raw !== 'object') return null;
  const word = norm(raw.word);
  if (!word || word.length > 28 || !/[A-Za-z0-9]/.test(word)) return null;
  if (recentSet.has(word.toLowerCase())) return null;

  const catKey = lower(raw.category);
  const category = categoryMap.get(catKey);
  if (!category) return null;

  const hint = norm(raw.hint);
  if (!hint || hint.length > 24 || !/[A-Za-z0-9]/.test(hint)) return null;
  if (hint.split(' ').length > 2) return null;
  if (DEFINITION_RE.test(hint)) return null;
  if (hasStemLeak(word, hint)) return null;

  if (!Array.isArray(raw.distractors)) return null;
  const used = new Set([word.toLowerCase()]);
  const distractors = [];
  for (const d of raw.distractors) {
    const clean = norm(d);
    const dk = clean.toLowerCase();
    if (!clean || clean.length > 28 || !/[A-Za-z0-9]/.test(clean)) continue;
    if (used.has(dk)) continue;
    used.add(dk);
    distractors.push(clean);
    if (distractors.length === 5) break;
  }
  if (distractors.length < 5) return null;

  return { word, category, hint, distractors, source: 'ai' };
}

function buildFallbackDistractors(entry, pool) {
  const sameCat = pool.filter((w) => w.category === entry.category);
  const src = sameCat.length >= 6 ? sameCat : pool;
  const used = new Set([entry.word.toLowerCase()]);
  const out = [];
  const shuffled = src.slice().sort(() => Math.random() - 0.5);
  for (const item of shuffled) {
    const k = item.word.toLowerCase();
    if (used.has(k)) continue;
    used.add(k);
    out.push(item.word);
    if (out.length === 5) break;
  }
  return out;
}

const RESPONSE_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      word: { type: 'string' },
      category: { type: 'string' },
      hint: { type: 'string' },
      distractors: {
        type: 'array',
        items: { type: 'string' },
      },
    },
    required: ['word', 'category', 'hint', 'distractors'],
  },
};

const SYSTEM_INSTRUCTION = [
  'You generate secret word cards for the Impostor party game.',
  'Audience: college friends and families in India (including Bengali speakers) playing in English.',
  'LANGUAGE: use simple, everyday English for ALL words, hints, and distractors. Never transliterate ordinary English words into Bengali or Hindi (no "Kukur", "Beral", "Boi", "Bhnar", etc.).',
  'Tone: familiar, concrete, fun, family-friendly words — no obscure or academic jargon.',
  `Categories (use exact spelling, spread evenly across the ${BATCH_SIZE} cards): ${CATEGORIES.join(', ')}.`,
  'Keep ~8 cards across classic, College Life, and Daily Life categories in plain English, and 2 cards in India & Bengali Culture (simple widely known names like cities, snacks, festivals, landmarks, transport).',
  'HINT RULE (CRITICAL): the hint goes to the IMPOSTOR. Write EXACTLY ONE single English word (NEVER 2 or 3 words, NO spaces, NO definitions). Make it subtle and lateral so it fits at least 3 other words in the same category. Style examples (do NOT reuse these words): Oven, Memory, Salt, Gate, Curfew, Clay, Yellow, Midnight.',
  'Never share a root/stem with the secret word or give away unique dead-giveaway traits (no "trunk" for Elephant, no "slice" for Pizza, no "fang" for Vampire, no "stethoscope" for Doctor).',
  'distractors: exactly 5 different everyday English words from the SAME category (no duplicates, never equal to word).',
].join(' ');

async function callGeminiBatch(recentWords) {
  const client = getClient();
  if (!client) return null;
  if (!canSpendQuota()) return null;

  const model = process.env.AI_MODEL || DEFAULT_MODEL;
  const avoid = recentWords.slice(-RECENT_LIMIT);
  const input = [
    `Generate ${BATCH_SIZE} unique Impostor word cards across the allowed categories.`,
    avoid.length ? `Do NOT repeat any of these words: ${avoid.join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n');

  noteQuotaCall();

  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Gemini batch timeout')), REQUEST_TIMEOUT_MS);
  });

  try {
    const response = await Promise.race([
      client.interactions.create({
        model,
        store: false,
        system_instruction: SYSTEM_INSTRUCTION,
        input,
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
      }),
      timeoutPromise,
    ]);
    const text = response && response.output_text;
    if (!text) return null;
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : null;
  } finally {
    clearTimeout(timer);
  }
}

export function createDeck(fallbackWords = FALLBACK_WORDS, options = {}) {
  return {
    fallbackWords,
    queue: [],
    recent: [],
    inflight: false,
    nextAllowedAt: 0,
    generator: typeof options.generator === 'function' ? options.generator : callGeminiBatch,
    cooldownMs: Number.isFinite(options.cooldownMs) ? options.cooldownMs : REFILL_COOLDOWN_MS,
    backoffMs: Number.isFinite(options.backoffMs) ? options.backoffMs : ERROR_BACKOFF_MS,
    hasKeyFn: typeof options.hasKeyFn === 'function' ? options.hasKeyFn : () => Boolean(process.env.GEMINI_API_KEY),
  };
}

function recordRecent(deck, word) {
  const k = lower(word);
  if (!k) return;
  deck.recent = deck.recent.filter((w) => w !== k);
  deck.recent.push(k);
  if (deck.recent.length > RECENT_LIMIT) deck.recent.splice(0, deck.recent.length - RECENT_LIMIT);
}

export function prefetch(deck) {
  if (!deck || deck.inflight) return Promise.resolve(false);
  if (!deck.hasKeyFn()) return Promise.resolve(false);
  if (deck.queue.length >= LOW_WATER) return Promise.resolve(false);
  const now = Date.now();
  if (now < deck.nextAllowedAt) return Promise.resolve(false);

  deck.inflight = true;
  deck.nextAllowedAt = now + deck.cooldownMs;

  return Promise.resolve()
    .then(() => deck.generator(deck.recent.concat(deck.queue.map((c) => lower(c.word)))))
    .then((items) => {
      if (!Array.isArray(items)) {
        deck.nextAllowedAt = Date.now() + deck.backoffMs;
        return false;
      }
      const seen = new Set(deck.recent.concat(deck.queue.map((c) => lower(c.word))));
      let added = 0;
      for (const raw of items) {
        const card = validateCard(raw, seen);
        if (!card) continue;
        seen.add(card.word.toLowerCase());
        deck.queue.push(card);
        added++;
      }
      return added > 0;
    })
    .catch(() => {
      deck.nextAllowedAt = Date.now() + deck.backoffMs;
      return false;
    })
    .finally(() => {
      deck.inflight = false;
    });
}

export function drawCard(deck, lastWord = null) {
  const lastKey = lower(lastWord);

  while (deck.queue.length > 0) {
    const card = deck.queue.shift();
    if (lower(card.word) === lastKey) continue;
    recordRecent(deck, card.word);
    if (deck.queue.length < LOW_WATER) prefetch(deck);
    return card;
  }

  // Instant fallback to curated deck.
  const recentSet = new Set(deck.recent);
  let candidates = deck.fallbackWords.filter(
    (w) => lower(w.word) !== lastKey && !recentSet.has(lower(w.word))
  );
  if (!candidates.length) {
    candidates = deck.fallbackWords.filter((w) => lower(w.word) !== lastKey);
  }
  if (!candidates.length) candidates = deck.fallbackWords;

  const entry = candidates[Math.floor(Math.random() * candidates.length)];
  const distractors = buildFallbackDistractors(entry, deck.fallbackWords);
  recordRecent(deck, entry.word);
  prefetch(deck);
  return {
    word: entry.word,
    category: entry.category,
    hint: entry.hint,
    distractors,
    source: 'deck',
  };
}

export { escapeRegExp };
