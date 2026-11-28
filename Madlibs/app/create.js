// app/create.js
// "Write your own story" builder: a title + story text with [blank]-style
// markers, a live preview of the parse result, and two ways to save it --
// play it immediately or just stash it for later from the home screen.
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import Styles from '../styles/page-styles';
import { parseStorySource } from '../lib/custom-templates';
import { useGame } from '../lib/game-context';

export default function CreateScreen() {
    const router = useRouter();
    const { addCustomTemplate, startGame } = useGame();
    const [title, setTitle] = useState('');
    const [source, setSource] = useState('');

    const parsed = useMemo(() => parseStorySource(title, source), [title, source]);

    function handleSaveAndPlay() {
        if (!parsed.ok) return;
        addCustomTemplate(parsed.template);
        startGame(parsed.template.id);
        router.replace(`/play/${parsed.template.id}`);
    }

    function handleSaveOnly() {
        if (!parsed.ok) return;
        addCustomTemplate(parsed.template);
        router.replace('/');
    }

    return (
        <ScrollView contentContainerStyle={Styles.screen}>
            <Text style={Styles.title}>Write your own story</Text>
            <TextInput
                style={Styles.input}
                value={title}
                onChangeText={setTitle}
                placeholder="Story title"
                maxLength={40}
            />
            <TextInput
                style={Styles.multilineInput}
                value={source}
                onChangeText={setSource}
                placeholder="Once upon a time, [name] went to [place]..."
                multiline
                maxLength={1000}
            />
            <Text style={Styles.promptExample}>Wrap blanks in brackets, e.g. [noun]</Text>
            {parsed.ok ? (
                <Text style={Styles.cardMeta}>
                    {parsed.template.blanks.length} blank{parsed.template.blanks.length === 1 ? '' : 's'}:{' '}
                    {parsed.template.blanks.map((b) => b.type).join(', ')}
                </Text>
            ) : (
                <Text style={Styles.errorText}>{parsed.error}</Text>
            )}
            <View style={Styles.buttonRow}>
                <Pressable
                    style={[Styles.button, !parsed.ok ? Styles.buttonDisabled : null]}
                    onPress={handleSaveAndPlay}
                    disabled={!parsed.ok}
                >
                    <Text style={Styles.buttonText}>Save & Play</Text>
                </Pressable>
                <Pressable
                    style={[Styles.secondaryButton, !parsed.ok ? Styles.buttonDisabled : null]}
                    onPress={handleSaveOnly}
                    disabled={!parsed.ok}
                >
                    <Text style={Styles.secondaryButtonText}>Save</Text>
                </Pressable>
            </View>
        </ScrollView>
    );
}
