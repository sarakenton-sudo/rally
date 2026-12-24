import { View, Text, Pressable, Modal, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AI_CONSENT_BODY } from '@/lib/aiConsent';

/** The Allow / Not now ask shown before anything is sent to Anthropic (00111). */
export default function AiConsentSheet({ visible, busy, onAllow, onNotNow }: {
  visible: boolean; busy?: boolean; onAllow: () => void; onNotNow: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onNotNow}>
      <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' }}>
        <View className="bg-warm-white dark:bg-bark-light rounded-t-3xl px-5 pt-6 pb-10" style={{ maxWidth: 560, width: '100%', alignSelf: 'center' }}>
          <View className="w-11 h-11 rounded-full items-center justify-center mb-4" style={{ backgroundColor: '#7c3aed18' }}>
            <Ionicons name="sparkles" size={22} color="#7c3aed" />
          </View>
          <Text className="text-base text-bark dark:text-cream leading-6">{AI_CONSENT_BODY}</Text>
          <Pressable
            onPress={onAllow}
            disabled={busy}
            className="bg-rally-600 rounded-xl py-3.5 items-center mt-6 active:opacity-80"
            accessibilityRole="button"
            accessibilityLabel="Allow"
            testID="ai-consent-allow"
          >
            {busy ? <ActivityIndicator color="#FEFEFE" /> : <Text className="text-base font-bold text-cream">Allow</Text>}
          </Pressable>
          <Pressable
            onPress={onNotNow}
            disabled={busy}
            className="items-center py-3 mt-2 active:opacity-70"
            accessibilityRole="button"
            accessibilityLabel="Not now"
            testID="ai-consent-not-now"
          >
            <Text className="text-base font-semibold text-stone dark:text-parchment">Not now</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
