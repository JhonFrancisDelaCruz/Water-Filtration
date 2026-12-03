import React from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from '../components/Icon';
import { getColors, shadow, useTheme } from '../constants/theme';
import projectInfo from '../data/projectInfo';
import teamMembers from '../data/teamMembers';

const features = [
  ['activity', 'Real-Time Turbidity Monitoring', 'View the latest sensor value and reported status.'],
  ['trend', 'Live Monitoring Graph', 'Follow recent readings as new data arrives.'],
  ['history', 'Historical Graph', 'Review stored readings across time periods.'],
  ['refresh', 'Filtration Cycle Tracking', 'Manually record each pass through the filter.'],
  ['clock', 'Filtration History', 'Review cycle timing and associated readings.'],
  ['bell', 'Alerts and Notifications', 'See alert records created from sensor status changes.'],
];
const steps = [
  'Water passes through the filtration system.',
  'The turbidity sensor measures the water.',
  'The ESP32-S3 processes the sensor reading.',
  'The ESP32-S3 sends the reading to Supabase.',
  'AquaSense receives and displays the data.',
  'Users review readings and filtration history.',
];

export default function AboutScreen({ onBack }) {
  const { dark } = useTheme();
  const colors = getColors(dark);
  return (
    <ScrollView style={[styles.screen, { backgroundColor: colors.background }]} contentContainerStyle={styles.content}>
      <Pressable onPress={onBack} accessibilityRole="button" style={styles.back}>
        <Icon name="arrowLeft" size={20} color={colors.link} /><Text style={{ color: colors.link, fontWeight: '600' }}>Back</Text>
      </Pressable>
      <View style={[styles.hero, { backgroundColor: colors.primary }]}>
        <Icon name="droplets" size={34} color="#fff" />
        <Text style={styles.heroTitle}>About AquaSense</Text>
        <Text style={styles.heroSub}>Smarter Water Monitoring, Better Filtration.</Text>
      </View>

      <Text style={[styles.sectionTitle, { color: colors.textStrong }]}>About the project</Text>
      <Text style={[styles.paragraph, { color: colors.mutedText }]}>AquaSense is a monitoring application for a water filtration research project. It was developed to make turbidity readings and filtration progress easier to observe, including when water is manually returned through the filter for another pass. The project aims to help users follow sensor readings, record filtration cycles, and review how readings change over time. Turbidity readings alone do not establish that water is safe to use.</Text>

      <Text style={[styles.sectionTitle, { color: colors.textStrong }]}>Features</Text>
      <View style={styles.grid}>
        {features.map(([icon, title, description]) => (
          <View key={title} style={[styles.feature, shadow, { backgroundColor: colors.card }]}>
            <View style={[styles.iconBox, { backgroundColor: colors.softBlue }]}><Icon name={icon} size={19} color={colors.accent} /></View>
            <Text style={[styles.featureTitle, { color: colors.textStrong }]}>{title}</Text>
            <Text style={[styles.featureBody, { color: colors.mutedText }]}>{description}</Text>
          </View>
        ))}
      </View>

      <Text style={[styles.sectionTitle, { color: colors.textStrong }]}>How it works</Text>
      <View style={[styles.steps, { backgroundColor: colors.card }]}>
        {steps.map((step, index) => (
          <View key={step} style={styles.step}>
            <View style={[styles.number, { backgroundColor: colors.softBlue }]}><Text style={{ color: colors.link, fontWeight: '700' }}>{index + 1}</Text></View>
            <Text style={[styles.stepText, { color: colors.text }]}>{step}</Text>
          </View>
        ))}
      </View>

      <Text style={[styles.sectionTitle, { color: colors.textStrong }]}>Meet the team</Text>
      {teamMembers.map((member) => (
        <View key={member.id} style={[styles.person, shadow, { backgroundColor: colors.card }]}>
          {member.photo ? <Image source={{ uri: member.photo }} style={styles.avatar} /> : <View style={[styles.avatar, styles.avatarEmpty, { backgroundColor: colors.softBlue }]}><Icon name="user" size={30} color={colors.accent} /></View>}
          <Text style={[styles.personName, { color: colors.textStrong }]}>{member.name}</Text>
          <Text style={{ color: colors.link, marginTop: 3 }}>{member.role}</Text>
          <Text style={[styles.personBody, { color: colors.mutedText }]}>{member.biography}</Text>
          <Text style={[styles.personName, { color: colors.textStrong, marginTop: 12 }]}>Project contribution</Text>
          <Text style={[styles.personBody, { color: colors.mutedText }]}>{member.contribution}</Text>
          {member.socialLinks?.filter((link) => link.url).map((link) => <Text key={link.url} style={{ color: colors.link }}>{link.label}</Text>)}
        </View>
      ))}

      <Text style={[styles.sectionTitle, { color: colors.textStrong }]}>Research information</Text>
      <View style={[styles.info, { backgroundColor: colors.card }]}>
        {[
          ['Research title', projectInfo.researchTitle], ['Institution', projectInfo.institution],
          ['Department', projectInfo.department], ['Academic program', projectInfo.program],
          ['Research adviser', projectInfo.adviser], ['Acknowledgments', projectInfo.acknowledgments],
        ].map(([label, value]) => (
          <View key={label} style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: colors.mutedText }]}>{label}</Text>
            <Text style={[styles.infoValue, { color: colors.text }]}>{value}</Text>
          </View>
        ))}
      </View>
      <Text style={[styles.copyright, { color: colors.mutedText }]}>{projectInfo.copyright}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 36 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 10, alignSelf: 'flex-start' },
  hero: { borderRadius: 20, paddingVertical: 24, paddingHorizontal: 20, alignItems: 'center' },
  heroTitle: { color: '#fff', fontSize: 23, fontWeight: '700', marginTop: 8 },
  heroSub: { color: '#EAF8FF', fontSize: 13, marginTop: 4, textAlign: 'center' },
  sectionTitle: { fontSize: 17, fontWeight: '700', marginTop: 23, marginBottom: 10 },
  paragraph: { fontSize: 14, lineHeight: 21 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  feature: { width: '48%', flexGrow: 1, borderRadius: 15, padding: 13, minHeight: 150 },
  iconBox: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  featureTitle: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  featureBody: { fontSize: 12, lineHeight: 17, marginTop: 5 },
  steps: { borderRadius: 16, padding: 14, gap: 13 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  number: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  stepText: { flex: 1, fontSize: 13, lineHeight: 18 },
  person: { borderRadius: 16, padding: 16, alignItems: 'center' },
  avatar: { width: 76, height: 76, borderRadius: 38 },
  avatarEmpty: { alignItems: 'center', justifyContent: 'center' },
  personName: { fontSize: 15, fontWeight: '700', marginTop: 10 },
  personBody: { fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 7 },
  info: { borderRadius: 16, paddingHorizontal: 15, paddingVertical: 4 },
  infoRow: { paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#D6E2EC' },
  infoLabel: { fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4 },
  infoValue: { fontSize: 13, lineHeight: 18, marginTop: 4 },
  copyright: { fontSize: 11, textAlign: 'center', marginTop: 18 },
});

