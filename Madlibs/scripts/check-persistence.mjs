#!/usr/bin/env node
// scripts/check-persistence.mjs
// Zero-dependency check for lib/persistence.js. Loads it (and the equally
// import-free data/templates.js) as data: URL modules so this can run in
// plain Node without jest/jest-expo or a bundler -- see NEXT.md for why
// those aren't wired up yet. Run with `npm run check` from Madlibs/.

import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const load = async (rel) =>
    import(
        'data:text/javascript;base64,' +
            Buffer.from(await readFile(new URL(rel, import.meta.url))).toString('base64')
    );

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        passed += 1;
    } catch (err) {
        failed += 1;
        console.error(`FAIL: ${name}`);
        console.error(err && err.message ? err.message : err);
    }
}

function makeFakeBackend() {
    const store = new Map();
    return {
        store,
        getItem: async (key) => (store.has(key) ? store.get(key) : null),
        setItem: async (key, value) => {
            store.set(key, value);
        },
        removeItem: async (key) => {
            store.delete(key);
        },
    };
}

async function main() {
    const persistence = await load('../lib/persistence.js');
    const customTemplatesModule = await load('../lib/custom-templates.js');
    const templatesModule = await load('../data/templates.js');
    const TEMPLATES = templatesModule.default;

    const {
        SNAPSHOT_VERSION,
        HISTORY_LIMIT,
        newGameId,
        serializeGame,
        parseGame,
        answeredCount,
        continueTarget,
        continueHref,
        makeHistoryEntry,
        addToHistory,
        parseHistory,
        createGameStore,
        serializeHistory,
        historyHref,
        findHistoryEntry,
        removeFromHistory,
        historyShareText,
        historyPreview,
        normalizeParam,
        historyAnswers,
        HISTORY_ENTRY_VERSION,
        HISTORY_KEY,
        CUSTOM_TEMPLATES_KEY,
    } = persistence;

    const {
        parseStorySource,
        isCustomTemplateId,
        serializeCustomTemplates,
        parseCustomTemplates,
        mergeTemplates,
        CUSTOM_TEMPLATE_LIMIT,
    } = customTemplatesModule;

    function getTemplate(id) {
        return TEMPLATES.find((t) => t.id === id);
    }

    // Mirrors buildStory + storyToText from lib/story.js (see fakeRenderText
    // above for why this harness can't import story.js directly) -- used to
    // verify a custom template's `parts` render back to the original source
    // with answers substituted in for the blanks.
    function renderParts(t, answers) {
        return t.parts.map((part) => (typeof part === 'string' ? part : answers[part.blank])).join('');
    }

    const template = getTemplate('space-vacation'); // 6 blanks: b1..b6

    // -- parseGame --------------------------------------------------------
    test('parseGame: null/undefined/number return null', () => {
        assert.equal(parseGame(null, getTemplate), null);
        assert.equal(parseGame(undefined, getTemplate), null);
        assert.equal(parseGame(5, getTemplate), null);
    });

    test('parseGame: malformed JSON returns null', () => {
        assert.equal(parseGame('{not json', getTemplate), null);
    });

    test('parseGame: non-object JSON returns null', () => {
        assert.equal(parseGame('[]', getTemplate), null);
    });

    test('parseGame: wrong version returns null', () => {
        const raw = JSON.stringify({ v: 2, gameId: 'g1', templateId: 'space-vacation', answers: {} });
        assert.equal(parseGame(raw, getTemplate), null);
    });

    test('parseGame: unknown templateId returns null', () => {
        const raw = JSON.stringify({ v: SNAPSHOT_VERSION, gameId: 'g1', templateId: 'nope', answers: {} });
        assert.equal(parseGame(raw, getTemplate), null);
    });

    test('parseGame: valid round trip preserves answers', () => {
        const answers = { b1: 'Mars', b2: 'Rex' };
        const raw = serializeGame({ gameId: 'g1', templateId: 'space-vacation', answers });
        const result = parseGame(raw, getTemplate);
        assert.deepEqual(result.answers, answers);
        assert.equal(result.templateId, 'space-vacation');
        assert.equal(result.gameId, 'g1');
    });

    test('parseGame: junk answers are removed', () => {
        const raw = JSON.stringify({
            v: SNAPSHOT_VERSION,
            gameId: 'g1',
            templateId: 'space-vacation',
            answers: {
                bUnknown: 'nope',
                b1: 42,
                b2: '   ',
                b3: 'x'.repeat(31),
                b4: '  padded  ',
            },
        });
        const result = parseGame(raw, getTemplate);
        assert.deepEqual(result.answers, { b4: 'padded' });
    });

    test('parseGame: missing gameId gets a fresh id', () => {
        const raw = JSON.stringify({ v: SNAPSHOT_VERSION, templateId: 'space-vacation', answers: {} });
        const result = parseGame(raw, getTemplate);
        assert.equal(typeof result.gameId, 'string');
        assert.ok(result.gameId.length > 0);
    });

    // -- continueTarget / continueHref -------------------------------------
    test('continueTarget: zero answers returns null', () => {
        assert.equal(continueTarget(template, {}), null);
    });

    test('continueTarget: partial answers point to first unanswered index, including a gap', () => {
        assert.deepEqual(continueTarget(template, { b1: 'x', b3: 'y' }), { kind: 'blank', index: 1 });
    });

    test('continueTarget: full set gives result', () => {
        const answers = { b1: 'a', b2: 'b', b3: 'c', b4: 'd', b5: 'e', b6: 'f' };
        assert.deepEqual(continueTarget(template, answers), { kind: 'result' });
    });

    test('continueHref: result maps to /page2', () => {
        assert.equal(continueHref('space-vacation', { kind: 'result' }), '/page2');
    });

    test('continueHref: blank maps to exact wizard URL', () => {
        assert.equal(
            continueHref('space-vacation', { kind: 'blank', index: 2 }),
            '/play/space-vacation?resume=1&blank=2'
        );
    });

    test('continueHref: null target returns null', () => {
        assert.equal(continueHref('space-vacation', null), null);
    });

    // -- answeredCount --------------------------------------------------------
    test('answeredCount: counts non-empty answers on a partial set', () => {
        assert.equal(answeredCount(template, { b1: 'a', b2: '', b3: 'c' }), 2);
    });

    // -- makeHistoryEntry / addToHistory ---------------------------------------
    test('makeHistoryEntry: builds a v2 entry with injected now and answers', () => {
        const entry = makeHistoryEntry({
            gameId: 'g1',
            templateId: 't1',
            title: 'T',
            text: 'hi',
            answers: { b1: 'Mars' },
            now: () => 42,
        });
        assert.deepEqual(entry, {
            v: 2,
            gameId: 'g1',
            templateId: 't1',
            title: 'T',
            text: 'hi',
            completedAt: 42,
            answers: { b1: 'Mars' },
        });
        assert.equal(entry.v, HISTORY_ENTRY_VERSION);
    });

    test('makeHistoryEntry: with no answers leaves out the answers key, v is still 2', () => {
        const entry = makeHistoryEntry({ gameId: 'g1', templateId: 't1', title: 'T', text: 'hi', now: () => 42 });
        assert.equal(entry.v, 2);
        assert.ok(!('answers' in entry));
    });

    test('makeHistoryEntry: copies answers, mutating the input afterwards does not change the entry', () => {
        const answers = { b1: 'Mars' };
        const entry = makeHistoryEntry({ gameId: 'g1', templateId: 't1', title: 'T', text: 'hi', answers, now: () => 42 });
        answers.b1 = 'Pluto';
        answers.b2 = 'new';
        assert.deepEqual(entry.answers, { b1: 'Mars' });
    });

    test('addToHistory: adding puts the entry first', () => {
        const existing = [{ gameId: 'old', templateId: 't', title: 'T', text: 'x', completedAt: 1 }];
        const entry = { gameId: 'new', templateId: 't', title: 'T2', text: 'y', completedAt: 2 };
        const result = addToHistory(existing, entry);
        assert.equal(result[0].gameId, 'new');
        assert.equal(result.length, 2);
    });

    test('addToHistory: duplicate gameId replaces and moves to front, no dupes', () => {
        const existing = [
            { gameId: 'a', templateId: 't', title: 'A', text: 'old', completedAt: 1 },
            { gameId: 'b', templateId: 't', title: 'B', text: 'x', completedAt: 2 },
        ];
        const entry = { gameId: 'a', templateId: 't', title: 'A', text: 'new', completedAt: 3 };
        const result = addToHistory(existing, entry);
        assert.equal(result.length, 2);
        assert.equal(result[0].text, 'new');
        assert.equal(result.filter((e) => e.gameId === 'a').length, 1);
    });

    test('addToHistory: cap is 10', () => {
        const existing = Array.from({ length: 10 }, (_, i) => ({
            gameId: `g${i}`,
            templateId: 't',
            title: 'T',
            text: 'x',
            completedAt: i,
        }));
        const entry = { gameId: 'new', templateId: 't', title: 'T', text: 'y', completedAt: 99 };
        const result = addToHistory(existing, entry);
        assert.equal(result.length, HISTORY_LIMIT);
        assert.equal(result[0].gameId, 'new');
    });

    test('addToHistory: bad input treated as []', () => {
        const entry = { gameId: 'a', templateId: 't', title: 'T', text: 'x', completedAt: 1 };
        assert.deepEqual(addToHistory(null, entry), [entry]);
        assert.deepEqual(addToHistory(undefined, entry), [entry]);
        assert.deepEqual(addToHistory('nope', entry), [entry]);
    });

    // -- parseHistory -----------------------------------------------------
    test('parseHistory: corrupt JSON gives []', () => {
        assert.deepEqual(parseHistory('{not json'), []);
    });

    test('parseHistory: non-array JSON gives []', () => {
        assert.deepEqual(parseHistory(JSON.stringify({ a: 1 })), []);
    });

    test('parseHistory: invalid entries are filtered out', () => {
        const raw = JSON.stringify([
            { gameId: 'a', templateId: 't', title: 'T', text: 'x', completedAt: 1 },
            { gameId: 'b', templateId: 't', title: 'T' },
            { gameId: 'c', templateId: 't', title: 'T', text: 'x', completedAt: 'nope' },
            null,
            'nope',
        ]);
        const result = parseHistory(raw);
        assert.equal(result.length, 1);
        assert.equal(result[0].gameId, 'a');
    });

    test('parseHistory: more than 10 entries are cut to 10', () => {
        const list = Array.from({ length: 15 }, (_, i) => ({
            gameId: `g${i}`,
            templateId: 't',
            title: 'T',
            text: 'x',
            completedAt: i,
        }));
        assert.equal(parseHistory(JSON.stringify(list)).length, HISTORY_LIMIT);
    });

    test('parseHistory: keeps a legacy entry (no v, no answers) unchanged', () => {
        const legacy = { gameId: 'a', templateId: 't', title: 'T', text: 'x', completedAt: 1 };
        const result = parseHistory(JSON.stringify([legacy]));
        assert.equal(result.length, 1);
        assert.deepEqual(result[0], legacy);
    });

    test('parseHistory: keeps a v2 entry with answers intact', () => {
        const v2 = { v: 2, gameId: 'a', templateId: 't', title: 'T', text: 'x', completedAt: 1, answers: { b1: 'Mars' } };
        const result = parseHistory(JSON.stringify([v2]));
        assert.equal(result.length, 1);
        assert.deepEqual(result[0], v2);
    });

    test('parseHistory: answers that are null/array/string are removed, entry is kept', () => {
        const base = { gameId: 'a', templateId: 't', title: 'T', text: 'x', completedAt: 1 };
        const list = [
            { ...base, gameId: 'null', answers: null },
            { ...base, gameId: 'array', answers: ['Mars'] },
            { ...base, gameId: 'string', answers: 'Mars' },
        ];
        const result = parseHistory(JSON.stringify(list));
        assert.equal(result.length, 3);
        result.forEach((item) => assert.ok(!('answers' in item)));
    });

    test('parseHistory: drops non-string answer values but keeps the entry', () => {
        const raw = JSON.stringify([
            {
                gameId: 'a',
                templateId: 't',
                title: 'T',
                text: 'x',
                completedAt: 1,
                answers: { b1: 'Mars', b2: 42, b3: null, b4: 'Rex' },
            },
        ]);
        const result = parseHistory(raw);
        assert.equal(result.length, 1);
        assert.deepEqual(result[0].answers, { b1: 'Mars', b4: 'Rex' });
    });

    // -- historyAnswers -----------------------------------------------------
    const fullAnswers = { b1: 'Mars', b2: 'Rex', b3: 'aliens', b4: 'sparkly', b5: '7', b6: 'juggle' };

    // Mirrors buildStory + storyToText from lib/story.js closely enough to
    // test template-drift detection without loading story.js (it imports
    // data/templates.js by relative path, which this harness can't load as
    // a data: URL module).
    function fakeRenderText(t, answers) {
        return t.parts
            .map((part) => (typeof part === 'string' ? part : (answers[part.blank] || '___')))
            .join('');
    }

    test('historyAnswers: returns sanitized answers for a complete entry, no renderText', () => {
        const entry = { v: 2, gameId: 'a', templateId: 'space-vacation', title: 'T', text: 'x', completedAt: 1, answers: fullAnswers };
        assert.deepEqual(historyAnswers(entry, template), fullAnswers);
    });

    test('historyAnswers: null for a legacy entry, a missing blank, and a templateId mismatch', () => {
        const legacy = { gameId: 'a', templateId: 'space-vacation', title: 'T', text: 'x', completedAt: 1 };
        assert.equal(historyAnswers(legacy, template), null);

        const missingBlank = { ...legacy, answers: { b1: 'Mars', b2: 'Rex' } };
        assert.equal(historyAnswers(missingBlank, template), null);

        const mismatch = { ...legacy, templateId: 'monster-under-bed', answers: fullAnswers };
        assert.equal(historyAnswers(mismatch, template), null);
    });

    test('historyAnswers: null when renderText differs from entry.text, answers when it matches', () => {
        const matchingText = fakeRenderText(template, fullAnswers);
        const entry = { v: 2, gameId: 'a', templateId: 'space-vacation', title: 'T', text: matchingText, completedAt: 1, answers: fullAnswers };
        assert.deepEqual(historyAnswers(entry, template, fakeRenderText), fullAnswers);

        const driftedEntry = { ...entry, text: 'something else entirely' };
        assert.equal(historyAnswers(driftedEntry, template, fakeRenderText), null);
    });

    // -- createGameStore ----------------------------------------------------
    await (async () => {
        const backend = makeFakeBackend();
        const store = createGameStore(backend);
        await store.saveGame({ gameId: 'g1', templateId: 'space-vacation', answers: { b1: 'x' } });
        const loaded = await store.loadGame(getTemplate);
        test('createGameStore: saveGame then loadGame round trip', () => {
            assert.deepEqual(loaded, { gameId: 'g1', templateId: 'space-vacation', answers: { b1: 'x' } });
        });
    })();

    await (async () => {
        const backend = makeFakeBackend();
        const store = createGameStore(backend);
        await store.saveGame({ gameId: 'g1', templateId: 'space-vacation', answers: {} });
        await store.clearGame();
        const loaded = await store.loadGame(getTemplate);
        test('createGameStore: clearGame leads to loadGame returning null', () => {
            assert.equal(loaded, null);
        });
    })();

    await (async () => {
        const backend = {
            getItem: async () => {
                throw new Error('boom');
            },
            setItem: async () => {},
            removeItem: async () => {},
        };
        const store = createGameStore(backend);
        const game = await store.loadGame(getTemplate);
        const history = await store.loadHistory();
        test('createGameStore: getItem throwing/rejecting -> loadGame null, loadHistory []', () => {
            assert.equal(game, null);
            assert.deepEqual(history, []);
        });
    })();

    await (async () => {
        const backend = {
            getItem: async () => null,
            setItem: async () => {
                throw new Error('boom');
            },
            removeItem: async () => {},
        };
        const store = createGameStore(backend);
        let rejected = false;
        try {
            await store.saveGame({ gameId: 'g1', templateId: 'space-vacation', answers: {} });
        } catch (e) {
            rejected = true;
        }
        test('createGameStore: setItem rejecting does not reject the caller', () => {
            assert.equal(rejected, false);
        });
    })();

    await (async () => {
        const calls = [];
        const finalStore = new Map();
        const backend = {
            getItem: async (key) => (finalStore.has(key) ? finalStore.get(key) : null),
            setItem: (key, value) => {
                const delay = calls.length === 0 ? 30 : 1;
                calls.push(value);
                return new Promise((resolve) => {
                    setTimeout(() => {
                        finalStore.set(key, value);
                        resolve();
                    }, delay);
                });
            },
            removeItem: async (key) => {
                finalStore.delete(key);
            },
        };
        const store = createGameStore(backend);
        const p1 = store.saveGame({ gameId: 'g1', templateId: 'space-vacation', answers: { b1: 'first' } });
        const p2 = store.saveGame({ gameId: 'g1', templateId: 'space-vacation', answers: { b1: 'second' } });
        await Promise.all([p1, p2]);
        const loaded = await store.loadGame(getTemplate);
        test('createGameStore: write ordering keeps the second save', () => {
            assert.equal(loaded.answers.b1, 'second');
        });
    })();

    // -- newGameId ----------------------------------------------------------
    test('newGameId: deterministic with injected now/rng', () => {
        const now = () => 1000;
        const rng = () => 0.5;
        const id1 = newGameId(now, rng);
        const id2 = newGameId(now, rng);
        assert.equal(id1, id2);
        assert.equal(id1, (1000).toString(36) + '-' + Math.floor(0.5 * 1e6).toString(36));
    });

    // -- historyHref --------------------------------------------------------
    test('historyHref: round trip with encodeURIComponent', () => {
        assert.equal(historyHref('abc123'), '/history/abc123');
    });

    test('historyHref: special characters get encoded', () => {
        const id = 'a/b c?d';
        const href = historyHref(id);
        assert.equal(href, `/history/${encodeURIComponent(id)}`);
        assert.equal(decodeURIComponent(href.slice('/history/'.length)), id);
    });

    test('historyHref: empty string returns null', () => {
        assert.equal(historyHref(''), null);
    });

    test('historyHref: non-string input returns null', () => {
        assert.equal(historyHref(null), null);
        assert.equal(historyHref(undefined), null);
        assert.equal(historyHref(42), null);
    });

    // -- findHistoryEntry -----------------------------------------------------
    test('findHistoryEntry: finds a matching entry', () => {
        const list = [
            { gameId: 'a', templateId: 't', title: 'A', text: 'x', completedAt: 1 },
            { gameId: 'b', templateId: 't', title: 'B', text: 'y', completedAt: 2 },
        ];
        assert.deepEqual(findHistoryEntry(list, 'b'), list[1]);
    });

    test('findHistoryEntry: no match returns null', () => {
        const list = [{ gameId: 'a', templateId: 't', title: 'A', text: 'x', completedAt: 1 }];
        assert.equal(findHistoryEntry(list, 'nope'), null);
    });

    test('findHistoryEntry: non-array history returns null', () => {
        assert.equal(findHistoryEntry(null, 'a'), null);
        assert.equal(findHistoryEntry('nope', 'a'), null);
    });

    test('findHistoryEntry: bad id returns null', () => {
        const list = [{ gameId: 'a', templateId: 't', title: 'A', text: 'x', completedAt: 1 }];
        assert.equal(findHistoryEntry(list, ''), null);
        assert.equal(findHistoryEntry(list, null), null);
        assert.equal(findHistoryEntry(list, 42), null);
    });

    // -- removeFromHistory ------------------------------------------------
    test('removeFromHistory: removes the matching entry without mutating input', () => {
        const list = [
            { gameId: 'a', templateId: 't', title: 'A', text: 'x', completedAt: 1 },
            { gameId: 'b', templateId: 't', title: 'B', text: 'y', completedAt: 2 },
        ];
        const result = removeFromHistory(list, 'a');
        assert.deepEqual(result, [list[1]]);
        assert.equal(list.length, 2); // input untouched
    });

    test('removeFromHistory: missing id is a no-op (new array, same contents)', () => {
        const list = [{ gameId: 'a', templateId: 't', title: 'A', text: 'x', completedAt: 1 }];
        const result = removeFromHistory(list, 'nope');
        assert.deepEqual(result, list);
        assert.notEqual(result, list);
    });

    test('removeFromHistory: non-array input returns []', () => {
        assert.deepEqual(removeFromHistory(null, 'a'), []);
        assert.deepEqual(removeFromHistory(undefined, 'a'), []);
        assert.deepEqual(removeFromHistory('nope', 'a'), []);
    });

    // -- historyShareText ---------------------------------------------------
    test('historyShareText: matches the title + blank-line + text format', () => {
        const entry = { gameId: 'g1', templateId: 't1', title: 'My Story', text: 'Once upon a time.', completedAt: 1 };
        assert.equal(historyShareText(entry), 'My Story\n\nOnce upon a time.');
    });

    test('historyShareText: bad entry returns empty string', () => {
        assert.equal(historyShareText(null), '');
        assert.equal(historyShareText({}), '');
        assert.equal(historyShareText({ title: 'T' }), '');
    });

    // -- historyPreview -----------------------------------------------------
    test('historyPreview: exactly the limit is returned unchanged', () => {
        const text = 'x'.repeat(80);
        assert.equal(historyPreview(text), text);
    });

    test('historyPreview: over the limit is truncated with an ellipsis', () => {
        const text = 'x'.repeat(81);
        const result = historyPreview(text);
        assert.equal(result, `${'x'.repeat(80)}…`);
    });

    test('historyPreview: non-string input returns empty string', () => {
        assert.equal(historyPreview(null), '');
        assert.equal(historyPreview(undefined), '');
        assert.equal(historyPreview(42), '');
    });

    // -- normalizeParam -------------------------------------------------------
    test('normalizeParam: array returns its first item', () => {
        assert.equal(normalizeParam(['id1', 'id2']), 'id1');
    });

    test('normalizeParam: string is returned as-is', () => {
        assert.equal(normalizeParam('id1'), 'id1');
    });

    test('normalizeParam: undefined returns null', () => {
        assert.equal(normalizeParam(undefined), null);
    });

    test('normalizeParam: number returns null', () => {
        assert.equal(normalizeParam(42), null);
    });

    // -- round trip: addToHistory -> removeFromHistory -> serialize/parse ---
    await (async () => {
        const backend = makeFakeBackend();
        const store = createGameStore(backend);
        const entry = makeHistoryEntry({ gameId: 'g1', templateId: 'space-vacation', title: 'T', text: 'hi', now: () => 1 });
        const afterAdd = addToHistory([], entry);
        await store.saveHistory(afterAdd);
        const afterRemove = removeFromHistory(afterAdd, 'g1');
        await store.saveHistory(afterRemove);
        const loaded = await store.loadHistory();
        test('round trip: addToHistory -> removeFromHistory -> save/loadHistory ends up empty', () => {
            assert.deepEqual(loaded, []);
            assert.equal(backend.store.get(HISTORY_KEY), serializeHistory([]));
        });
    })();

    // -- round trip: legacy + v2 entries through createGameStore ------------
    await (async () => {
        const backend = makeFakeBackend();
        const store = createGameStore(backend);
        const legacy = { gameId: 'legacy', templateId: 'space-vacation', title: 'Legacy', text: 'old text', completedAt: 1 };
        const v2 = makeHistoryEntry({
            gameId: 'v2',
            templateId: 'space-vacation',
            title: 'New',
            text: 'new text',
            answers: fullAnswers,
            now: () => 2,
        });
        await store.saveHistory([v2, legacy]);
        const loaded = await store.loadHistory();
        test('round trip: a list mixing a legacy and a v2 entry reloads with the right shapes', () => {
            assert.equal(loaded.length, 2);
            const loadedV2 = loaded.find((item) => item.gameId === 'v2');
            const loadedLegacy = loaded.find((item) => item.gameId === 'legacy');
            assert.deepEqual(loadedV2, v2);
            assert.deepEqual(loadedLegacy, legacy);
            assert.ok(!('answers' in loadedLegacy));
        });
    })();

    // -- parseStorySource ---------------------------------------------------
    test('parseStorySource: single blank parses with a generated id', () => {
        const result = parseStorySource('My Story', 'I went to [place].', () => 'fixed1');
        assert.equal(result.ok, true);
        assert.equal(result.template.id, 'custom-fixed1');
        assert.equal(result.template.title, 'My Story');
        assert.equal(result.template.blanks.length, 1);
        assert.equal(result.template.blanks[0].type, 'place');
        assert.deepEqual(result.template.parts, ['I went to ', { blank: 'b1' }, '.']);
    });

    test('parseStorySource: multiple blanks get sequential keys in order', () => {
        const result = parseStorySource(
            'Trip',
            'I went to [place] with my [adjective] [noun].',
            () => 'fixed2'
        );
        assert.equal(result.ok, true);
        assert.deepEqual(result.template.blanks.map((b) => b.key), ['b1', 'b2', 'b3']);
        assert.deepEqual(result.template.blanks.map((b) => b.type), ['place', 'adjective', 'noun']);
    });

    test('parseStorySource: "A"/"An" label generation', () => {
        const result = parseStorySource('T', '[place] and [adjective] and [umbrella].', () => 'id');
        assert.equal(result.ok, true);
        assert.equal(result.template.blanks[0].label, 'A place');
        assert.equal(result.template.blanks[1].label, 'An adjective');
        assert.equal(result.template.blanks[2].label, 'An umbrella');
    });

    test('parseStorySource: title must be 1-40 chars after trim', () => {
        assert.equal(parseStorySource('   ', '[noun]').ok, false);
        assert.equal(parseStorySource('x'.repeat(41), '[noun]').ok, false);
        assert.equal(parseStorySource('x'.repeat(40), '[noun]').ok, true);
    });

    test('parseStorySource: story text max 1000 chars', () => {
        const longStory = `${'x'.repeat(995)}[noun]`; // 1001 chars
        assert.equal(parseStorySource('T', longStory).ok, false);
        assert.equal(parseStorySource('T', longStory.slice(0, 1000 - 6) + '[noun]').ok, true);
    });

    test('parseStorySource: at least 1 blank required', () => {
        const result = parseStorySource('T', 'no blanks here');
        assert.equal(result.ok, false);
        assert.match(result.error, /at least one blank/);
    });

    test('parseStorySource: at most 20 blanks', () => {
        const ok20 = Array.from({ length: 20 }, () => '[n]').join(' ');
        assert.equal(parseStorySource('T', ok20).ok, true);
        const bad21 = Array.from({ length: 21 }, () => '[n]').join(' ');
        const result = parseStorySource('T', bad21);
        assert.equal(result.ok, false);
        assert.match(result.error, /at most 20/);
    });

    test('parseStorySource: empty blank [] is an error', () => {
        const result = parseStorySource('T', 'a [] b');
        assert.equal(result.ok, false);
        assert.match(result.error, /cannot be empty/);
    });

    test('parseStorySource: unclosed [ is an error', () => {
        const result = parseStorySource('T', 'a [noun b');
        assert.equal(result.ok, false);
        assert.match(result.error, /matching/);
    });

    test('parseStorySource: nested [ is an error', () => {
        const result = parseStorySource('T', 'a [no[un] b');
        assert.equal(result.ok, false);
        assert.match(result.error, /nested/);
    });

    test('parseStorySource: blank type over 20 chars is an error', () => {
        const result = parseStorySource('T', `[${'x'.repeat(21)}]`);
        assert.equal(result.ok, false);
        assert.match(result.error, /20 characters/);
    });

    test('parseStorySource: blank type of exactly 20 chars is fine', () => {
        assert.equal(parseStorySource('T', `[${'x'.repeat(20)}]`).ok, true);
    });

    test('parseStorySource: parts render back to the source with answers filled in (roundtrip)', () => {
        const source = 'I went to [place] with my [adjective] [noun].';
        const result = parseStorySource('Trip', source, () => 'id');
        assert.equal(result.ok, true);
        const answers = { b1: 'Paris', b2: 'big', b3: 'dog' };
        const rendered = renderParts(result.template, answers);
        assert.equal(rendered, 'I went to Paris with my big dog.');
    });

    // -- isCustomTemplateId ---------------------------------------------------
    test('isCustomTemplateId: true only for the custom- prefix', () => {
        assert.equal(isCustomTemplateId('custom-abc'), true);
        assert.equal(isCustomTemplateId('space-vacation'), false);
        assert.equal(isCustomTemplateId(null), false);
        assert.equal(isCustomTemplateId(42), false);
    });

    // -- parseCustomTemplates -------------------------------------------------
    const goodCustom = parseStorySource('Trip', 'I went to [place].', () => 'good1').template;

    test('parseCustomTemplates: corrupt JSON gives []', () => {
        assert.deepEqual(parseCustomTemplates('{not json'), []);
    });

    test('parseCustomTemplates: non-array JSON gives []', () => {
        assert.deepEqual(parseCustomTemplates(JSON.stringify({ a: 1 })), []);
    });

    test('parseCustomTemplates: a malformed entry inside an otherwise-good list is dropped, the rest kept', () => {
        const malformed = { id: 'custom-bad', title: 'Bad', blanks: [{ key: 'b1', type: 'noun', label: 'A noun', example: '' }], parts: [] }; // part never references b1
        const list = [goodCustom, malformed];
        const result = parseCustomTemplates(JSON.stringify(list));
        assert.equal(result.length, 1);
        assert.equal(result[0].id, goodCustom.id);
    });

    test('parseCustomTemplates: wrong id prefix is dropped', () => {
        const wrongPrefix = { ...goodCustom, id: 'space-vacation-fake' };
        const result = parseCustomTemplates(JSON.stringify([wrongPrefix]));
        assert.equal(result.length, 0);
    });

    test('parseCustomTemplates: caps at 50, keeping the front (newest) entries', () => {
        const many = Array.from({ length: 60 }, (_, i) => ({
            ...goodCustom,
            id: `custom-${i}`,
        }));
        const result = parseCustomTemplates(JSON.stringify(many));
        assert.equal(result.length, CUSTOM_TEMPLATE_LIMIT);
        assert.equal(result[0].id, 'custom-0');
        assert.equal(result[49].id, 'custom-49');
    });

    // -- mergeTemplates ---------------------------------------------------
    test('mergeTemplates: built-in first, then custom, built-in wins a collision', () => {
        const colliding = { ...goodCustom, id: 'space-vacation' };
        const result = mergeTemplates(TEMPLATES, [goodCustom, colliding]);
        assert.equal(result.length, TEMPLATES.length + 1);
        assert.equal(result.find((t) => t.id === 'space-vacation'), TEMPLATES.find((t) => t.id === 'space-vacation'));
        assert.ok(result.some((t) => t.id === goodCustom.id));
    });

    // -- createGameStore: custom templates -----------------------------------
    await (async () => {
        const backend = makeFakeBackend();
        const store = createGameStore(backend);
        await store.saveCustomTemplates(serializeCustomTemplates([goodCustom]));
        const loaded = await store.loadCustomTemplates(parseCustomTemplates);
        test('createGameStore: saveCustomTemplates then loadCustomTemplates round trip', () => {
            assert.deepEqual(loaded, [goodCustom]);
            assert.equal(backend.store.get(CUSTOM_TEMPLATES_KEY), serializeCustomTemplates([goodCustom]));
        });
    })();

    await (async () => {
        const backend = {
            getItem: async () => {
                throw new Error('boom');
            },
            setItem: async () => {},
            removeItem: async () => {},
        };
        const store = createGameStore(backend);
        const loaded = await store.loadCustomTemplates(parseCustomTemplates);
        test('createGameStore: loadCustomTemplates falls back to [] on a read failure', () => {
            assert.deepEqual(loaded, []);
        });
    })();

    console.log(`${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
}

main();
