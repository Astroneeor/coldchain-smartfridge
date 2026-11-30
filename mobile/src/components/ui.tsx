import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme';

export function Screen({ children }: { children: ReactNode }) {
  const c = useTheme();
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View style={styles.inner}>{children}</View>
    </ScrollView>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  return <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.line }, style]}>{children}</View>;
}

export function T({ children, muted, small, bold, style }: { children: ReactNode; muted?: boolean; small?: boolean; bold?: boolean; style?: StyleProp<TextStyle> }) {
  const c = useTheme();
  return (
    <Text style={[{ color: muted ? c.muted : c.text, fontSize: small ? 13 : 16, lineHeight: small ? 18 : 22, fontWeight: bold ? '600' : '400' }, style]}>
      {children}
    </Text>
  );
}

export function H1({ children }: { children: ReactNode }) {
  const c = useTheme();
  return <Text style={[styles.h1, { color: c.text }]}>{children}</Text>;
}

export function H2({ children }: { children: ReactNode }) {
  const c = useTheme();
  return <Text style={[styles.h2, { color: c.text }]}>{children}</Text>;
}

export function Button({ title, onPress, kind = 'plain', small, disabled, busy, style }: {
  title: string; onPress: () => void; kind?: 'plain' | 'primary' | 'danger' | 'link'; small?: boolean; disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const c = useTheme();
  const primary = kind === 'primary';
  const link = kind === 'link';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.btn,
        small && styles.btnSmall,
        link ? styles.btnLink : { backgroundColor: primary ? c.accent : c.surface, borderColor: primary ? c.accent : c.line },
        (disabled || pressed) && { opacity: disabled ? 0.45 : 0.75 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={primary ? c.accentText : c.accent} /> : (
        <Text style={{ color: primary ? c.accentText : kind === 'danger' ? c.bad : link ? c.accent : c.text, fontWeight: '600', fontSize: small ? 14 : 16 }}>
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function ExcursionChip({ count, empty }: { count: number; empty?: boolean }) {
  const c = useTheme();
  const [bg, fg, label] = empty
    ? [c.bg, c.muted, 'No readings']
    : count === 0
      ? [c.okBg, c.ok, 'No excursions']
      : [c.badBg, c.bad, `${count} excursion${count === 1 ? '' : 's'}`];
  return (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      <Text style={{ color: fg, fontWeight: '700', fontSize: 12 }}>{label}</Text>
    </View>
  );
}

export function Pill({ label, on, onPress }: { label: string; on?: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable onPress={onPress} style={[styles.pill, { backgroundColor: on ? c.accent : c.bg, borderColor: on ? c.accent : c.line }]}>
      <Text style={{ color: on ? c.accentText : c.text, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

export function Banner({ kind, children }: { kind: 'ok' | 'bad' | 'info'; children: ReactNode }) {
  const c = useTheme();
  const bg = kind === 'ok' ? c.okBg : kind === 'bad' ? c.badBg : c.surface;
  return <View style={[styles.banner, { backgroundColor: bg, borderColor: kind === 'info' ? c.line : 'transparent' }]}>{children}</View>;
}

export const Row = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => (
  <View style={[styles.row, style]}>{children}</View>
);

const styles = StyleSheet.create({
  screen: { padding: 16, paddingBottom: 48 },
  inner: { width: '100%', maxWidth: 760, alignSelf: 'center', gap: 12 },
  card: { borderWidth: 1, borderRadius: 14, padding: 16, gap: 8 },
  h1: { fontSize: 26, fontWeight: '700', letterSpacing: -0.3 },
  h2: { fontSize: 17, fontWeight: '700' },
  btn: { minHeight: 46, paddingHorizontal: 16, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  btnSmall: { minHeight: 36, paddingHorizontal: 11 },
  btnLink: { borderWidth: 0, paddingHorizontal: 0, alignItems: 'flex-start' },
  chip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, alignSelf: 'flex-start' },
  pill: { paddingHorizontal: 13, minHeight: 36, justifyContent: 'center', borderRadius: 999, borderWidth: 1 },
  banner: { borderRadius: 14, padding: 14, borderWidth: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
});
