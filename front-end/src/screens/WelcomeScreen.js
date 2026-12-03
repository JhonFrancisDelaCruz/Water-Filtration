import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Button from '../components/Button';
import Icon from '../components/Icon';
import { getColors, shadow, useTheme } from '../constants/theme';

const features = [
  ['activity', 'Live turbidity', 'See the latest sensor reading and status.'],
  ['trend', 'Real-time graph', 'Follow recent readings as they arrive.'],
  ['history', 'Reading history', 'Review measurements over time.'],
  ['refresh', 'Filtration cycles', 'Record each manual filtration cycle.'],
  ['bell', 'Alerts and notifications', 'See changes reported by the sensor.'],
];

export default function WelcomeScreen({ onGetStarted, onOpenAbout }) {
  const { dark } = useTheme();
  const colors = getColors(dark);
  return (
    <ScrollView style={[styles.screen, { backgroundColor: colors.background }]} contentContainerStyle={styles.content}>
      <View style={[styles.hero, { backgroundColor: colors.primary }]}>
        <View style={styles.logo}><Icon name="droplets" size={38} color="#fff" /></View>
        <Text style={styles.brand}>AquaSense</Text>
        <Text style={styles.tagline}>Smarter Water Monitoring, Better Filtration.</Text>
        <View style={styles.illustration} accessibilityLabel="Water drop illustration">
          <View style={[styles.ripple, { width: 170, bottom: 9 }]} />
          <View style={[styles.ripple, { width: 120, bottom: 2 }]} />
          <Icon name="droplets" size={76} color="#fff" strokeWidth={1.3} />
        </View>
      </View>
      <View style={styles.intro}>
        <Text style={[styles.title, { color: colors.textStrong }]}>Welcome to AquaSense</Text>
        <Text style={[styles.body, { color: colors.mutedText }]}>AquaSense is a water filtration monitoring application designed to help users monitor turbidity readings, track filtration cycles, and understand changes in water clarity throughout the filtration process.</Text>
      </View>
      <Text style={[styles.sectionTitle, { color: colors.textStrong }]}>A clearer view of your process</Text>
      <View style={styles.features}>
        {features.map(([icon, title, description]) => (
          <View key={title} style={[styles.feature, shadow, { backgroundColor: colors.card }]}>
            <View style={[styles.iconBox, { backgroundColor: colors.softBlue }]}><Icon name={icon} size={19} color={colors.accent} /></View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.featureTitle, { color: colors.textStrong }]}>{title}</Text>
              <Text style={[styles.featureBody, { color: colors.mutedText }]}>{description}</Text>
            </View>
          </View>
        ))}
      </View>
      <Button title="Get Started" onPress={onGetStarted} height={54} style={styles.button} />
      <Text onPress={onOpenAbout} accessibilityRole="button" style={[styles.about, { color: colors.link }]}>Learn about the project</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 30 },
  hero: { minHeight: 300, paddingTop: 42, paddingHorizontal: 22, alignItems: 'center', borderBottomLeftRadius: 32, borderBottomRightRadius: 32, overflow: 'hidden' },
  logo: { width: 58, height: 58, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  brand: { color: '#fff', fontSize: 29, fontWeight: '700', marginTop: 10 },
  tagline: { color: '#EAF8FF', fontSize: 14, textAlign: 'center', marginTop: 4 },
  illustration: { height: 124, width: 190, marginTop: 16, alignItems: 'center', justifyContent: 'center' },
  ripple: { position: 'absolute', height: 14, borderRadius: 40, borderWidth: 1, borderColor: 'rgba(255,255,255,0.55)' },
  intro: { paddingHorizontal: 22, paddingTop: 24 },
  title: { fontSize: 21, fontWeight: '700' },
  body: { fontSize: 14, lineHeight: 21, marginTop: 8 },
  sectionTitle: { fontSize: 16, fontWeight: '700', marginHorizontal: 22, marginTop: 24, marginBottom: 10 },
  features: { paddingHorizontal: 16, gap: 9 },
  feature: { borderRadius: 15, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconBox: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  featureTitle: { fontSize: 14, fontWeight: '600' },
  featureBody: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  button: { marginHorizontal: 20, marginTop: 22 },
  about: { textAlign: 'center', marginTop: 15, fontSize: 13, fontWeight: '600', padding: 8 },
});

