import { Platform, Pressable, Text } from 'react-native';
import * as Clipboard from 'expo-clipboard';

/**
 * Paste, next to an invite code field. Apple's own Paste button where available
 * (no permission pop-up), otherwise a normal one (iPhone asks to allow the paste).
 */
export default function PasteInviteButton({ onText }: { onText: (text: string) => void }) {
  if (Platform.OS === 'web') return null; // invite links fill the code in on the web
  return Clipboard.isPasteButtonAvailable ? (
    <Clipboard.ClipboardPasteButton
      style={{ width: 96, height: 46, marginLeft: 8 }}
      displayMode="iconAndLabel"
      cornerStyle="large"
      backgroundColor="#3B82B0"
      foregroundColor="#FEFEFE"
      acceptedContentTypes={['plain-text', 'url']}
      onPress={(data) => { if (data.type === 'text') onText(data.text); }}
      testID="paste-invite"
    />
  ) : (
    <Pressable onPress={async () => onText(await Clipboard.getStringAsync().catch(() => ''))} accessibilityRole="button" accessibilityLabel="Paste invite code" testID="paste-invite" style={{ backgroundColor: '#3B82B0', borderRadius: 12, height: 46, justifyContent: 'center', paddingHorizontal: 18, marginLeft: 8 }}>
      <Text style={{ fontSize: 15, color: '#FEFEFE', fontFamily: 'NunitoSans-Bold' }}>Paste</Text>
    </Pressable>
  );
}
