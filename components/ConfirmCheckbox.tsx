import { Pressable, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

/** A required "I confirm…" tick box. `dark` is for the navy sign-up screen. */
export default function ConfirmCheckbox({ label, checked, onChange, dark }: { label: string; checked: boolean; onChange: (v: boolean) => void; dark?: boolean }) {
  return (
    <Pressable
      onPress={() => onChange(!checked)}
      className="flex-row items-start mb-4 active:opacity-70"
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      aria-checked={checked}
      accessibilityLabel={label}
    >
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={20} color={dark ? (checked ? '#7DBDD9' : 'rgba(255,255,255,0.6)') : '#3B82B0'} />
      <Text className={dark ? 'flex-1 ml-2 text-sm' : 'flex-1 ml-2 text-sm text-bark dark:text-cream'} style={dark ? { color: 'rgba(255,255,255,0.85)' } : undefined}>{label}</Text>
    </Pressable>
  );
}
