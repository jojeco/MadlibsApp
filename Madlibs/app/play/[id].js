// app/play/[id].js
// Word-collection wizard: one blank at a time, with validation and a
// visible progress indicator.
import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import Styles from '../../styles/page-styles';
import { validateWord, isComplete } from '../../lib/story';
import { useGame } from '../../lib/game-context';

export default function PlayScreen() {
    // Route params can come back as an array when a path is matched more
    // than once; normalize to a plain string before looking the story up.
    const params = useLocalSearchParams();
    const id = Array.isArray(params.id) ? params.id[0] : params.id;
    const resume = Array.isArray(params.resume) ? params.resume[0] : params.resume;
    const blankParam = Array.isArray(params.blank) ? params.blank[0] : params.blank;
    const router = useRouter();
    const { answers, setAnswer, startGame, resumeGame, completeGame, lookupTemplate, ready } = useGame();
    const template = lookupTemplate(id);

    const [index, setIndex] = useState(0);
    const [draft, setDraft] = useState('');
    const [error, setError] = useState(null);

    // Fresh entry (picker / "play this one again") starts with a clean slate.
    // With ?resume=1 (from the result screen) keep the existing answers and
    // jump to the requested blank (?blank=N) so one word can be fixed in place.
    useEffect(() => {
        if (template) {
            if (resume && Array.isArray(template.blanks) && template.blanks.length > 0) {
                const last = template.blanks.length - 1;
                const parsed = parseInt(blankParam, 10);
                const startIndex = Number.isNaN(parsed) ? 0 : Math.min(Math.max(parsed, 0), last);
                resumeGame(id);
                setIndex(startIndex);
                setDraft(answers[template.blanks[startIndex].key] || '');
            } else {
                startGame(id);
                setIndex(0);
                setDraft('');
            }
            setError(null);
        }
        // Boolean(template) re-runs this once a custom template (loaded
        // async from storage) becomes available, so a direct link/resume
        // to a custom story still starts/resumes it instead of silently
        // no-oping on the first render where it isn't loaded yet.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, resume, blankParam, Boolean(template)]);

    if (!template || !Array.isArray(template.blanks) || template.blanks.length === 0) {
        // Custom templates load async; don't flash "not found" while that's
        // still in flight -- only built-ins resolve synchronously anyway.
        if (!ready) {
            return (
                <View style={Styles.screen}>
                    <Text style={Styles.title}>Loading…</Text>
                </View>
            );
        }
        return (
            <View style={Styles.screen}>
                <Text style={Styles.title}>Story not found</Text>
                <Link href="/" style={Styles.link}>
                    <Text style={Styles.linkText}>Back to stories</Text>
                </Link>
            </View>
        );
    }

    // The reset effect runs *after* render, so if this screen is reused for a
    // different story the stale index can briefly point past the new (shorter)
    // template's last blank. Clamp it so we never read an undefined blank.
    const current = Math.min(index, template.blanks.length - 1);
    const blank = template.blanks[current];
    const willFinish = isComplete(template, { ...answers, [blank.key]: 'x' });

    function goToBlank(nextIndex) {
        setIndex(nextIndex);
        setDraft(answers[template.blanks[nextIndex].key] || '');
        setError(null);
    }

    function handleNext() {
        const result = validateWord(draft);
        if (!result.ok) {
            setError(result.error);
            return;
        }
        const nextAnswers = { ...answers, [blank.key]: result.value };
        setAnswer(blank.key, result.value);
        if (isComplete(template, nextAnswers)) {
            completeGame(nextAnswers);
            if (resume) {
                router.replace('/page2');
            } else {
                router.push('/page2');
            }
            return;
        }
        if (resume) {
            const firstUnansweredIndex = template.blanks.findIndex((b) => {
                const value = nextAnswers[b.key];
                return typeof value !== 'string' || value.trim().length === 0;
            });
            goToBlank(firstUnansweredIndex);
        } else {
            goToBlank(current + 1);
        }
    }

    function handleBack() {
        if (current === 0) return;
        // Save the current draft before leaving it, so Back doesn't discard an
        // unsubmitted word -- but never block Back, and never overwrite with
        // an empty/invalid draft.
        const result = validateWord(draft);
        if (result.ok) {
            setAnswer(blank.key, result.value);
        }
        goToBlank(current - 1);
    }

    return (
        <View style={Styles.screen}>
            <Text style={Styles.progress}>
                Blank {current + 1} of {template.blanks.length}
            </Text>
            <Text style={Styles.promptLabel}>{blank.label}</Text>
            <Text style={Styles.promptExample}>e.g. {blank.example}</Text>
            <TextInput
                style={[Styles.input, error ? Styles.inputError : null]}
                value={draft}
                autoFocus
                onChangeText={(text) => {
                    setDraft(text);
                    if (error) setError(null);
                }}
                onSubmitEditing={handleNext}
                placeholder={blank.type}
            />
            {error ? <Text style={Styles.errorText}>{error}</Text> : null}
            <View style={Styles.buttonRow}>
                <Pressable
                    style={[Styles.button, current === 0 ? Styles.buttonDisabled : null]}
                    onPress={handleBack}
                    disabled={current === 0}
                >
                    <Text style={Styles.buttonText}>Back</Text>
                </Pressable>
                <Pressable style={Styles.button} onPress={handleNext}>
                    <Text style={Styles.buttonText}>{willFinish ? (resume ? 'Save word' : 'See my story') : 'Next'}</Text>
                </Pressable>
            </View>
        </View>
    );
}
