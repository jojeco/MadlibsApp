// lib/persistence.js
// Pure save/restore logic for the in-progress game and the finished-story
// history -- no React, no react-native, and no imports of any kind. Kept
// dependency-free so scripts/check-persistence.mjs can load it directly as
// a data: URL module in plain Node, without a bundler.
//
// Anything this module needs from a template (the blanks list, a template
// lookup function) is passed in as an argument rather than imported, so it
// stays testable in isolation.

export const GAME_KEY = 'madlibs:game:v1';
export const HISTORY_KEY = 'madlibs:history:v1';
export const CUSTOM_TEMPLATES_KEY = 'madlibs:custom-templates:v1';
export const SNAPSHOT_VERSION = 1;
export const HISTORY_LIMIT = 10;
export const HISTORY_ENTRY_VERSION = 2;

/** Deterministic-when-injected id for a fresh game. */
export function newGameId(now = Date.now, rng = Math.random) {
    return now().toString(36) + '-' + Math.floor(rng() * 1e6).toString(36);
}

/**
 * Keep only answers for keys that exist on the template, trimmed and
 * within the same 1-30 character window as `validateWord` in lib/story.js.
 * Anything else (unknown key, non-string, empty/whitespace, too long) is
 * dropped. Bad input of any kind returns {}.
 */
export function sanitizeAnswers(template, answers) {
    if (!template || !Array.isArray(template.blanks) || !answers || typeof answers !== 'object') {
        return {};
    }
    const result = {};
    for (const blank of template.blanks) {
        const raw = answers[blank.key];
        if (typeof raw !== 'string') continue;
        const value = raw.trim();
        if (value.length < 1 || value.length > 30) continue;
        result[blank.key] = value;
    }
    return result;
}

/** Serialize an in-progress game snapshot for storage. */
export function serializeGame({ gameId, templateId, answers }) {
    return JSON.stringify({ v: SNAPSHOT_VERSION, gameId, templateId, answers });
}

/**
 * Parse a stored game snapshot. Never throws -- returns null for anything
 * that doesn't look like a valid snapshot for a template that still exists.
 */
export function parseGame(raw, getTemplate) {
    if (raw == null || typeof raw !== 'string') return null;

    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        return null;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.v !== SNAPSHOT_VERSION) return null;
    if (typeof parsed.templateId !== 'string') return null;

    const template = getTemplate(parsed.templateId);
    if (!template) return null;

    const gameId = typeof parsed.gameId === 'string' ? parsed.gameId : newGameId();
    const answers = sanitizeAnswers(template, parsed.answers);

    return { gameId, templateId: parsed.templateId, answers };
}

/** Count of blanks with a non-empty trimmed answer. */
export function answeredCount(template, answers) {
    if (!template || !Array.isArray(template.blanks)) return 0;
    const safe = answers || {};
    return template.blanks.reduce((count, blank) => {
        const value = safe[blank.key];
        return typeof value === 'string' && value.trim().length > 0 ? count + 1 : count;
    }, 0);
}

/**
 * Where a "Continue" tap should take the player: null when there's nothing
 * to continue (bad template or zero answers), `{ kind: 'result' }` when
 * every blank is filled, otherwise the first unanswered blank's index.
 */
export function continueTarget(template, answers) {
    if (!template || !Array.isArray(template.blanks) || template.blanks.length === 0) return null;
    const safe = answers || {};
    if (answeredCount(template, safe) === 0) return null;

    for (let i = 0; i < template.blanks.length; i += 1) {
        const value = safe[template.blanks[i].key];
        if (!(typeof value === 'string' && value.trim().length > 0)) {
            return { kind: 'blank', index: i };
        }
    }
    return { kind: 'result' };
}

/** Turn a continueTarget() result into a route href, or null. */
export function continueHref(templateId, target) {
    if (!target) return null;
    if (target.kind === 'result') return '/page2';
    if (target.kind === 'blank') return `/play/${templateId}?resume=1&blank=${target.index}`;
    return null;
}

/**
 * Build a finished-story history entry. `answers` is kept as a shallow copy
 * (so later mutating the caller's object doesn't change the saved entry)
 * when it's an object; otherwise the `answers` key is left out entirely so
 * the shape stays predictable.
 */
export function makeHistoryEntry({ gameId, templateId, title, text, answers, now = Date.now }) {
    const entry = { v: HISTORY_ENTRY_VERSION, gameId, templateId, title, text, completedAt: now() };
    if (answers && typeof answers === 'object') {
        entry.answers = { ...answers };
    }
    return entry;
}

/**
 * Pure history update: drop any existing entry with the same gameId, put
 * the new entry first, and cap the result at `limit`. Bad history input is
 * treated as an empty list.
 */
export function addToHistory(history, entry, limit = HISTORY_LIMIT) {
    const safe = Array.isArray(history) ? history : [];
    const filtered = safe.filter((item) => !(item && item.gameId === entry.gameId));
    return [entry, ...filtered].slice(0, limit);
}

/** Serialize the history list for storage. */
export function serializeHistory(list) {
    return JSON.stringify(Array.isArray(list) ? list : []);
}

/**
 * Clean up an already-valid history item's `answers` field without ever
 * dropping the entry itself: missing stays missing, a plain object keeps
 * only its string-valued keys, and anything else (null, array, string,
 * number) is removed entirely.
 */
function normalizeHistoryAnswers(item) {
    if (item.answers === undefined) return item;
    if (item.answers && typeof item.answers === 'object' && !Array.isArray(item.answers)) {
        const clean = {};
        for (const key of Object.keys(item.answers)) {
            if (typeof item.answers[key] === 'string') clean[key] = item.answers[key];
        }
        return { ...item, answers: clean };
    }
    const { answers, ...rest } = item;
    return rest;
}

/**
 * Parse a stored history list. Never throws -- corrupt JSON, non-array
 * JSON, or individually malformed entries are dropped rather than
 * propagated, and the result is capped at HISTORY_LIMIT. A legacy (v1,
 * no `answers`) entry is still valid; a bad `answers` field is cleaned up
 * rather than causing the whole entry to be dropped.
 */
export function parseHistory(raw) {
    if (raw == null || typeof raw !== 'string') return [];

    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        return [];
    }

    if (!Array.isArray(parsed)) return [];

    const valid = parsed.filter((item) => {
        return (
            item &&
            typeof item === 'object' &&
            typeof item.gameId === 'string' &&
            typeof item.templateId === 'string' &&
            typeof item.title === 'string' &&
            typeof item.text === 'string' &&
            typeof item.completedAt === 'number' &&
            Number.isFinite(item.completedAt)
        );
    });

    return valid.map(normalizeHistoryAnswers).slice(0, HISTORY_LIMIT);
}

/** Build the href for a history-detail route, or null for a bad id. */
export function historyHref(gameId) {
    if (typeof gameId !== 'string' || gameId.length === 0) return null;
    return `/history/${encodeURIComponent(gameId)}`;
}

/**
 * Find a history entry by gameId. Returns null when there's no match, the
 * history isn't an array, or gameId isn't a non-empty string.
 */
export function findHistoryEntry(history, gameId) {
    if (!Array.isArray(history) || typeof gameId !== 'string' || gameId.length === 0) {
        return null;
    }
    const found = history.find((item) => item && item.gameId === gameId);
    return found || null;
}

/**
 * Sanitized per-blank answers for a history entry against its template, or
 * `null` -- which means "treat as a legacy text-only entry": bad
 * entry/template, a non-object `answers`, a `templateId` that doesn't match
 * the template, a missing blank, or (when `renderText` is given) rendered
 * text that no longer matches `entry.text` -- e.g. the template was edited
 * since the story was saved, so we never show or remix a different story
 * than the one the player actually finished.
 */
export function historyAnswers(entry, template, renderText) {
    if (!entry || !template || !Array.isArray(template.blanks)) return null;
    if (!entry.answers || typeof entry.answers !== 'object' || Array.isArray(entry.answers)) return null;
    if (entry.templateId !== template.id) return null;

    const clean = sanitizeAnswers(template, entry.answers);
    if (!template.blanks.every((blank) => blank.key in clean)) return null;
    if (typeof renderText === 'function' && renderText(template, clean) !== entry.text) return null;

    return clean;
}

/**
 * Pure removal: a new array without the entry matching gameId. Never
 * mutates the input. Non-array input is treated as [].
 */
export function removeFromHistory(history, gameId) {
    if (!Array.isArray(history)) return [];
    return history.filter((item) => !(item && item.gameId === gameId));
}

/**
 * Plain-text share body for a history entry, in the same
 * `${title}\n\n${text}` shape as buildShareText in lib/story.js. Returns ''
 * for a bad entry.
 */
export function historyShareText(entry) {
    if (!entry || typeof entry.title !== 'string' || typeof entry.text !== 'string') return '';
    return `${entry.title}\n\n${entry.text}`;
}

/**
 * Shorten story text for a list preview, appending an ellipsis when it was
 * cut. Non-string input returns ''.
 */
export function historyPreview(text, limit = 80) {
    if (typeof text !== 'string') return '';
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

/**
 * Normalize an expo-router param that may come back as a string, an array
 * (when a path segment matches more than once), or something else entirely.
 * Array -> first item (if it's a string); string -> as-is; anything else,
 * including a first item that isn't a string, -> null.
 */
export function normalizeParam(value) {
    const raw = Array.isArray(value) ? value[0] : value;
    return typeof raw === 'string' ? raw : null;
}

/**
 * Wrap an AsyncStorage-shaped backend ({ getItem, setItem, removeItem },
 * all promise-returning) with the save/load logic above. Every write goes
 * through a single queue so writes settle in call order and a rejected
 * write never propagates to the caller; reads independently fall back to
 * null/[] on any failure.
 */
export function createGameStore(backend) {
    let queue = Promise.resolve();

    function enqueueWrite(op) {
        queue = queue.then(() => op()).catch(() => {});
        return queue;
    }

    function loadGame(getTemplate) {
        return Promise.resolve()
            .then(() => backend.getItem(GAME_KEY))
            .then((raw) => parseGame(raw, getTemplate))
            .catch(() => null);
    }

    function saveGame(snapshot) {
        return enqueueWrite(() => backend.setItem(GAME_KEY, serializeGame(snapshot)));
    }

    function clearGame() {
        return enqueueWrite(() => backend.removeItem(GAME_KEY));
    }

    function loadHistory() {
        return Promise.resolve()
            .then(() => backend.getItem(HISTORY_KEY))
            .then((raw) => parseHistory(raw))
            .catch(() => []);
    }

    function saveHistory(list) {
        return enqueueWrite(() => backend.setItem(HISTORY_KEY, serializeHistory(list)));
    }

    // Custom templates follow the exact same shape as loadGame/saveGame
    // above, except the parser is passed in rather than hardcoded: this
    // module has zero imports, so it can't import parseCustomTemplates
    // itself (see lib/custom-templates.js).
    function loadCustomTemplates(parse) {
        return Promise.resolve()
            .then(() => backend.getItem(CUSTOM_TEMPLATES_KEY))
            .then((raw) => parse(raw))
            .catch(() => []);
    }

    function saveCustomTemplates(serialized) {
        return enqueueWrite(() => backend.setItem(CUSTOM_TEMPLATES_KEY, serialized));
    }

    return { loadGame, saveGame, clearGame, loadHistory, saveHistory, loadCustomTemplates, saveCustomTemplates };
}
