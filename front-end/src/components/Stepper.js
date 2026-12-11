import React from 'react';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';

// steps: string[]
// current: index of the step being worked on (steps.length = all finished)
// status: 'running' | 'failed'  (applies to the current step)
export default function Stepper({ steps, current, status = 'running', failText = 'Failed' }) {
  const { dark } = useTheme();
  const colors = getColors(dark);
  return (
    <View>
      {steps.map((label, i) => {
        const state =
          i < current ? 'done' : i === current ? (status === 'failed' ? 'bad' : 'now') : 'wait';
        const last = i === steps.length - 1;
        return (
          <View key={label} style={[styles.step, !last && { paddingBottom: 22 }]}>
            {!last && (
              <View style={[styles.line, { backgroundColor: state === 'done' ? colors.primary : colors.divider }]} />
            )}
            <View style={[styles.dot, {
                backgroundColor: state === 'done' ? colors.primary : state === 'bad' ? colors.softSurface : colors.card,
                borderColor: state === 'now' ? colors.primary : colors.border,
              borderWidth: state === 'now' || state === 'wait' ? 2 : 0,
            }]}>
                {state === 'done' && <Icon name="check" size={16} color={colors.accentText} strokeWidth={3} />}
                {state === 'bad' && <Icon name="x" size={16} color={colors.mutedText} strokeWidth={3} />}
                {state === 'now' && <ActivityIndicator size="small" color={colors.primary} />}
              {state === 'wait' && <Text style={[styles.num, { color: colors.mutedText }]}>{i + 1}</Text>}
            </View>
            <View style={styles.texts}>
              <Text style={[styles.title, { color: state === 'bad' || state === 'wait' ? colors.mutedText : colors.textStrong }]}>
                {label}
              </Text>
              {state === 'now' && <Text style={[styles.now, { color: colors.textStrong }]}>In progress…</Text>}
              {state === 'bad' && <Text style={[styles.bad, { color: colors.mutedText }]}>{failText}</Text>}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row', gap: 14 },
  line: { position: 'absolute', left: 15, top: 34, bottom: 2, width: 2 },
  dot: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  num: { fontSize: 13, fontWeight: '600' },
  texts: { flex: 1, justifyContent: 'center' },
  title: { fontSize: 14, fontWeight: '600' },
  now: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  bad: { fontSize: 12, fontWeight: '600', marginTop: 2 },
});
