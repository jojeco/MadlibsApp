// index.js
import { useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Styles from '../styles/page-styles';
import TEMPLATES from '../data/templates';
import { useGame } from '../lib/game-context';
import { blankCount, pickRandomTemplateId } from '../lib/story';
import { mergeTemplates } from '../lib/custom-templates';
import { answeredCount, continueHref, continueTarget, historyHref, historyPreview } from '../lib/persistence';

export default function Page() {
    const router = useRouter();
    const {
        startGame,
        ready,
        templateId,
        answers,
        history,
        reset,
        clearHistory,
        customTemplates,
        lookupTemplate,
        removeCustomTemplate,
    } = useGame();
    const [lastPickedId, setLastPickedId] = useState(null);

    function handlePick(id) {
        setLastPickedId(id);
        startGame(id);
        router.push(`/play/${id}`);
    }

    function handleSurprise() {
        const id = pickRandomTemplateId(mergeTemplates(TEMPLATES, customTemplates), lastPickedId);
        if (!id) return; // nothing to play; no crash, no nav
        handlePick(id);
    }

    // Only offer "Continue" once hydration has resolved, the saved
    // templateId still points at a real template, and at least one blank
    // has an answer -- a picked-but-untouched template doesn't get a card.
    const continueTemplate = ready ? lookupTemplate(templateId) : undefined;
    const target = continueTemplate ? continueTarget(continueTemplate, answers) : null;

    function handleContinue() {
        const href = continueHref(templateId, target);
        if (href) router.push(href);
    }

    // Asks for confirmation before a destructive action: react-native-web's
    // Alert.alert is a no-op, so web falls back to window.confirm; native
    // uses the real Alert.
    function confirmThen(title, message, confirmLabel, onConfirm) {
        if (Platform.OS === 'web') {
            if (typeof window !== 'undefined' && window.confirm(`${title} ${message}`)) {
                onConfirm();
            }
        } else {
            Alert.alert(title, message, [
                { text: 'Cancel', style: 'cancel' },
                { text: confirmLabel, style: 'destructive', onPress: onConfirm },
            ]);
        }
    }

    function handleClearHistory() {
        confirmThen('Clear all recent stories?', "This can't be undone.", 'Clear', clearHistory);
    }

    function handleDiscard() {
        confirmThen('Discard this story?', 'Your words so far will be lost.', 'Discard', reset);
    }

    function handleDeleteCustom(id) {
        confirmThen('Delete this story?', "This can't be undone.", 'Delete', () => removeCustomTemplate(id));
    }

    return (
        <ScrollView contentContainerStyle={Styles.screen}>
            <Text style={Styles.title}>Mad Libs</Text>
            <Text style={Styles.subtitle}>Pick a story to fill in</Text>

            {target ? (
                <View style={Styles.continueCard}>
                    <Text style={Styles.continueHeading}>Continue where you left off</Text>
                    <Text style={Styles.continueTitle}>{continueTemplate.title}</Text>
                    <Text style={Styles.continueMeta}>
                        {target.kind === 'result'
                            ? 'Finished, tap to view'
                            : `${answeredCount(continueTemplate, answers)} of ${blankCount(continueTemplate)} words filled in`}
                    </Text>
                    <View style={Styles.buttonRow}>
                        <Pressable style={Styles.button} onPress={handleContinue}>
                            <Text style={Styles.buttonText}>Continue</Text>
                        </Pressable>
                        <Pressable style={Styles.secondaryButton} onPress={handleDiscard}>
                            <Text style={Styles.secondaryButtonText}>Discard</Text>
                        </Pressable>
                    </View>
                </View>
            ) : null}

            <Pressable style={Styles.surpriseButton} onPress={handleSurprise}>
                <Text style={Styles.surpriseButtonText}>Surprise me</Text>
            </Pressable>
            <View style={Styles.buttonRow}>
                <Pressable style={Styles.button} onPress={() => router.push('/create')}>
                    <Text style={Styles.buttonText}>Write your own story</Text>
                </Pressable>
            </View>
            {TEMPLATES.map((template) => (
                <Pressable
                    key={template.id}
                    style={Styles.card}
                    onPress={() => handlePick(template.id)}
                >
                    <Text style={Styles.cardTitle}>{template.title}</Text>
                    <Text style={Styles.cardMeta}>{blankCount(template)} blanks</Text>
                </Pressable>
            ))}

            {ready && customTemplates.length > 0 ? (
                <View>
                    <Text style={Styles.sectionHeading}>My stories</Text>
                    {customTemplates.map((template) => (
                        <View key={template.id} style={Styles.card}>
                            <Text style={Styles.cardTitle}>{template.title}</Text>
                            <Text style={Styles.cardMeta}>{blankCount(template)} blanks</Text>
                            <View style={Styles.buttonRow}>
                                <Pressable style={Styles.button} onPress={() => handlePick(template.id)}>
                                    <Text style={Styles.buttonText}>Play</Text>
                                </Pressable>
                                <Pressable
                                    style={Styles.secondaryButton}
                                    onPress={() => handleDeleteCustom(template.id)}
                                >
                                    <Text style={Styles.secondaryButtonText}>Delete</Text>
                                </Pressable>
                            </View>
                        </View>
                    ))}
                </View>
            ) : null}

            {ready && history.length > 0 ? (
                <View>
                    <Text style={Styles.sectionHeading}>Recent stories</Text>
                    {history.map((entry) => (
                        <Pressable
                            key={entry.gameId}
                            style={Styles.historyItem}
                            onPress={() => router.push(historyHref(entry.gameId))}
                        >
                            <Text style={Styles.historyTitle}>{entry.title}</Text>
                            <Text style={Styles.historyMeta}>
                                {new Date(entry.completedAt).toLocaleDateString()}
                            </Text>
                            <Text style={Styles.historyText}>{historyPreview(entry.text)}</Text>
                            <Text style={Styles.historyHint}>Tap to open</Text>
                        </Pressable>
                    ))}
                    <Pressable style={Styles.secondaryButton} onPress={handleClearHistory}>
                        <Text style={Styles.secondaryButtonText}>Clear history</Text>
                    </Pressable>
                </View>
            ) : null}
        </ScrollView>
    );
}
