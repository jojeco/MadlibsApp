// lib/custom-templates.js
// Player-authored Mad Libs stories ("Write your own story"). A custom story
// becomes a normal template object -- { id, title, blanks, parts } -- the
// same shape as the built-ins in data/templates.js, so every screen that
// already knows how to play a template (wizard, result, history, remix,
// share, "Surprise me") works unchanged once template lookup also checks
// here.
//
// No imports of any kind (same rule as lib/persistence.js) so
// scripts/check-persistence.mjs can load this as a data: URL module in
// plain Node, without a bundler.

export const CUSTOM_ID_PREFIX = 'custom-';
// Cap on the stored custom-templates list. Newest first (see
// addCustomTemplate in lib/game-context.js), so capping is a slice of the
// front -- same "slice from the front keeps the newest" pattern as
// HISTORY_LIMIT in lib/persistence.js, applied here instead to storage size.
export const CUSTOM_TEMPLATE_LIMIT = 50;

const MAX_TITLE_LENGTH = 40;
const MAX_STORY_LENGTH = 1000;
const MAX_BLANK_TYPE_LENGTH = 20;
const MAX_BLANKS = 20;

function defaultIdSuffix() {
    return Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
}

/** "A noun" / "An adjective" -- "An" when the word starts with a vowel. */
function articleFor(word) {
    return /^[aeiou]/i.test(word) ? 'An' : 'A';
}

/**
 * Parse player-entered story source ("I went to [place] with my [adjective]
 * [noun].") into a template object with the same shape as a built-in
 * template. `idFn`, when given, supplies the id's suffix (after the
 * `custom-` prefix) so tests get a fixed id; without it a Date.now()+random
 * suffix is used, same pattern as newGameId() in lib/persistence.js.
 * Returns `{ ok: true, template }` or `{ ok: false, error }`.
 */
export function parseStorySource(title, source, idFn) {
    const safeTitle = typeof title === 'string' ? title.trim() : '';
    if (safeTitle.length < 1 || safeTitle.length > MAX_TITLE_LENGTH) {
        return { ok: false, error: `Title must be 1-${MAX_TITLE_LENGTH} characters` };
    }

    const safeSource = typeof source === 'string' ? source.trim() : '';
    if (safeSource.length === 0) {
        return { ok: false, error: 'Story text is required' };
    }
    if (safeSource.length > MAX_STORY_LENGTH) {
        return { ok: false, error: `Story text must be ${MAX_STORY_LENGTH} characters or fewer` };
    }

    const parts = [];
    const blanks = [];
    let textBuf = '';
    let blankBuf = '';
    let inBracket = false;

    for (let i = 0; i < safeSource.length; i += 1) {
        const ch = safeSource[i];
        if (ch === '[') {
            if (inBracket) {
                return { ok: false, error: 'Brackets cannot be nested' };
            }
            if (textBuf.length > 0) {
                parts.push(textBuf);
                textBuf = '';
            }
            inBracket = true;
            blankBuf = '';
        } else if (ch === ']' && inBracket) {
            const type = blankBuf.trim();
            if (type.length === 0) {
                return { ok: false, error: 'Blanks cannot be empty -- try [noun] instead of []' };
            }
            if (type.length > MAX_BLANK_TYPE_LENGTH) {
                return { ok: false, error: `Blank type must be ${MAX_BLANK_TYPE_LENGTH} characters or fewer` };
            }
            if (blanks.length >= MAX_BLANKS) {
                return { ok: false, error: `Stories can have at most ${MAX_BLANKS} blanks` };
            }
            const key = `b${blanks.length + 1}`;
            blanks.push({ key, type, label: `${articleFor(type)} ${type}`, example: '' });
            parts.push({ blank: key });
            inBracket = false;
        } else if (inBracket) {
            blankBuf += ch;
        } else {
            textBuf += ch;
        }
    }

    if (inBracket) {
        return { ok: false, error: 'Every [ needs a matching ]' };
    }
    if (textBuf.length > 0) {
        parts.push(textBuf);
    }
    if (blanks.length === 0) {
        return { ok: false, error: 'Add at least one blank, e.g. [noun]' };
    }

    const suffix = typeof idFn === 'function' ? idFn() : defaultIdSuffix();
    return { ok: true, template: { id: CUSTOM_ID_PREFIX + suffix, title: safeTitle, blanks, parts } };
}

/** True for any id beginning with the custom-template prefix. */
export function isCustomTemplateId(id) {
    return typeof id === 'string' && id.startsWith(CUSTOM_ID_PREFIX);
}

function isValidBlank(b) {
    return (
        b &&
        typeof b === 'object' &&
        typeof b.key === 'string' &&
        b.key.length > 0 &&
        typeof b.type === 'string' &&
        b.type.length > 0 &&
        b.type.length <= MAX_BLANK_TYPE_LENGTH &&
        typeof b.label === 'string' &&
        typeof b.example === 'string'
    );
}

/**
 * A custom template is valid when its id has the right prefix, its title
 * and blanks are within the same bounds parseStorySource enforces, and
 * `parts`/`blanks` are mutually consistent: every blank key is referenced
 * by exactly one `{ blank }` marker in `parts`, and every marker points at
 * a real blank (no orphans either way).
 */
function isValidTemplate(t) {
    if (!t || typeof t !== 'object') return false;
    if (!isCustomTemplateId(t.id)) return false;
    if (typeof t.title !== 'string' || t.title.length < 1 || t.title.length > MAX_TITLE_LENGTH) return false;
    if (!Array.isArray(t.blanks) || t.blanks.length < 1 || t.blanks.length > MAX_BLANKS) return false;
    if (!t.blanks.every(isValidBlank)) return false;
    if (!Array.isArray(t.parts)) return false;

    const blankKeys = new Set(t.blanks.map((b) => b.key));
    if (blankKeys.size !== t.blanks.length) return false; // duplicate keys

    const partKeys = new Set();
    for (const part of t.parts) {
        if (typeof part === 'string') continue;
        if (!part || typeof part !== 'object' || typeof part.blank !== 'string') return false;
        if (!blankKeys.has(part.blank)) return false;
        partKeys.add(part.blank);
    }
    if (partKeys.size !== blankKeys.size) return false; // every blank must be referenced

    return true;
}

/** Serialize the custom-templates list for storage. */
export function serializeCustomTemplates(list) {
    return JSON.stringify(Array.isArray(list) ? list : []);
}

/**
 * Parse a stored custom-templates list. Never throws -- corrupt JSON,
 * non-array JSON, or an individually malformed entry are dropped (one at a
 * time, not the whole list) rather than propagated. Capped at
 * CUSTOM_TEMPLATE_LIMIT, keeping the front of the list (the newest entries
 * -- see addCustomTemplate).
 */
export function parseCustomTemplates(raw) {
    if (raw == null || typeof raw !== 'string') return [];

    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        return [];
    }

    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidTemplate).slice(0, CUSTOM_TEMPLATE_LIMIT);
}

/** Built-in templates first, then custom ones; a built-in id always wins a collision. */
export function mergeTemplates(builtIn, custom) {
    const base = Array.isArray(builtIn) ? builtIn : [];
    const extra = Array.isArray(custom) ? custom : [];
    const builtInIds = new Set(base.map((t) => t && t.id));
    return [...base, ...extra.filter((t) => t && !builtInIds.has(t.id))];
}
