// lib/game-context.js
// Small shared game-state context: which template is active and the
// answers collected so far. Mounted once in app/_layout.js so both the
// wizard route and the result screen see the same state without needing
// to serialize answers into the URL.
//
// Also owns persistence: the in-progress game and the finished-story
// history are hydrated from storage on mount and kept saved as they
// change, via lib/storage.js (a thin AsyncStorage wrapper around the pure
// logic in lib/persistence.js).

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { addToHistory, makeHistoryEntry, newGameId, removeFromHistory } from './persistence';
import { CUSTOM_TEMPLATE_LIMIT, parseCustomTemplates, serializeCustomTemplates } from './custom-templates';
import { gameStore } from './storage';
import { buildStory, getTemplate, isComplete, storyToText } from './story';

const GameContext = createContext(null);

export function GameProvider({ children }) {
    const [gameId, setGameId] = useState(null);
    const [templateId, setTemplateId] = useState(null);
    const [answers, setAnswers] = useState({});
    const [history, setHistory] = useState([]);
    const [customTemplates, setCustomTemplates] = useState([]);
    const [ready, setReady] = useState(false);
    const touchedRef = useRef(false);

    // Checks built-in templates first, then custom ones, so every screen
    // that plays, shares, or resumes a template can treat the two
    // identically.
    const lookupTemplate = useCallback(
        (id) => getTemplate(id) || customTemplates.find((t) => t.id === id),
        [customTemplates]
    );

    // Hydrate custom templates first, then the saved game and history. The
    // in-progress game is only loaded once custom templates are in hand
    // (via `lookup` below) so an unfinished game on a custom story isn't
    // dropped just because its template hadn't loaded yet. If the player
    // does anything (setAnswer/startGame/resumeGame/reset) before this
    // resolves, touchedRef flips true and the loaded game snapshot is
    // thrown away so the player's live action wins -- the loaded history
    // and custom templates are still applied either way.
    useEffect(() => {
        let cancelled = false;

        gameStore
            .loadCustomTemplates(parseCustomTemplates)
            .then((loadedCustom) => {
                if (cancelled) return null;
                setCustomTemplates(loadedCustom);
                const lookup = (id) => getTemplate(id) || loadedCustom.find((t) => t.id === id);
                return Promise.all([gameStore.loadGame(lookup), gameStore.loadHistory()]);
            })
            .then((result) => {
                if (cancelled || !result) return;
                const [snapshot, loadedHistory] = result;
                setHistory(loadedHistory);
                if (!touchedRef.current && snapshot) {
                    setGameId(snapshot.gameId);
                    setTemplateId(snapshot.templateId);
                    setAnswers(snapshot.answers);
                }
            })
            .catch(() => {
                // loadGame/loadHistory/loadCustomTemplates already swallow
                // storage errors; this is a last-resort guard so hydration
                // can never leave `ready` false.
            })
            .finally(() => {
                if (!cancelled) setReady(true);
            });

        return () => {
            cancelled = true;
        };
    }, []);

    // Save the in-progress game whenever it changes, once hydration has
    // resolved (saving earlier would overwrite the saved game with the
    // empty initial state before it's even loaded).
    useEffect(() => {
        if (!ready) return;
        if (templateId === null) {
            gameStore.clearGame();
        } else {
            gameStore.saveGame({ gameId, templateId, answers });
        }
    }, [ready, gameId, templateId, answers]);

    // Save history whenever it changes, once hydration has resolved.
    useEffect(() => {
        if (!ready) return;
        gameStore.saveHistory(history);
    }, [ready, history]);

    // Save custom templates whenever they change, once hydration has resolved.
    useEffect(() => {
        if (!ready) return;
        gameStore.saveCustomTemplates(serializeCustomTemplates(customTemplates));
    }, [ready, customTemplates]);

    const setAnswer = useCallback((key, value) => {
        touchedRef.current = true;
        setAnswers((prev) => ({ ...prev, [key]: value }));
    }, []);

    const startGame = useCallback((id) => {
        touchedRef.current = true;
        setGameId(newGameId());
        setTemplateId(id);
        setAnswers({});
    }, []);

    // Switch to a template while keeping whatever answers are already stored.
    // startGame stays the hard reset; this is the "come back and edit" path.
    const resumeGame = useCallback((id) => {
        touchedRef.current = true;
        setTemplateId(id);
    }, []);

    const reset = useCallback(() => {
        touchedRef.current = true;
        setGameId(null);
        setTemplateId(null);
        setAnswers({});
    }, []);

    // Called when the last blank is filled in. finalAnswers is passed in
    // explicitly because setAnswer's update hasn't been applied to `answers`
    // yet at the point handleNext calls this.
    const completeGame = useCallback(
        (finalAnswers) => {
            const template = lookupTemplate(templateId);
            // History must never store a story with unfilled '___' blanks, regardless of what the caller already checked.
            if (!template || !isComplete(template, finalAnswers)) return;
            const text = storyToText(buildStory(template, finalAnswers));
            setHistory((prev) =>
                addToHistory(
                    prev,
                    makeHistoryEntry({
                        gameId: gameId || newGameId(),
                        templateId,
                        title: template.title,
                        text,
                        answers: finalAnswers,
                    })
                )
            );
        },
        [gameId, templateId, lookupTemplate]
    );

    const clearHistory = useCallback(() => {
        setHistory([]);
    }, []);

    // New custom templates go to the front (newest first), same ordering
    // CUSTOM_TEMPLATE_LIMIT/parseCustomTemplates assume when capping.
    const addCustomTemplate = useCallback((template) => {
        setCustomTemplates((prev) => [template, ...prev].slice(0, CUSTOM_TEMPLATE_LIMIT));
    }, []);

    const removeCustomTemplate = useCallback((id) => {
        setCustomTemplates((prev) => prev.filter((t) => t.id !== id));
    }, []);

    const removeHistoryEntry = useCallback((gameIdToRemove) => {
        setHistory((prev) => removeFromHistory(prev, gameIdToRemove));
    }, []);

    // Load a history entry's saved answers into a fresh game so the player
    // can change a word and finish again. Always a new gameId, so finishing
    // the remix saves a new history entry and leaves the original alone.
    const remixGame = useCallback((templateIdToRemix, answersToRemix) => {
        touchedRef.current = true;
        setGameId(newGameId());
        setTemplateId(templateIdToRemix);
        setAnswers({ ...answersToRemix });
    }, []);

    const value = useMemo(
        () => ({
            gameId,
            templateId,
            answers,
            history,
            customTemplates,
            ready,
            setAnswer,
            startGame,
            resumeGame,
            reset,
            completeGame,
            clearHistory,
            removeHistoryEntry,
            remixGame,
            lookupTemplate,
            addCustomTemplate,
            removeCustomTemplate,
        }),
        [
            gameId,
            templateId,
            answers,
            history,
            customTemplates,
            ready,
            setAnswer,
            startGame,
            resumeGame,
            reset,
            completeGame,
            clearHistory,
            removeHistoryEntry,
            remixGame,
            lookupTemplate,
            addCustomTemplate,
            removeCustomTemplate,
        ]
    );

    return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

/** Access the shared game state. Must be used within a <GameProvider>. */
export function useGame() {
    const ctx = useContext(GameContext);
    if (!ctx) {
        throw new Error('useGame must be used within a GameProvider');
    }
    return ctx;
}
