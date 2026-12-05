import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Button from '../components/Button';
import Icon from '../components/Icon';
import { getColors, useTheme } from '../constants/theme';
import { isSupabaseConfigured } from '../services/supabase';

export default function AuthScreen({
  authError,
  passwordRecovery = false,
  onSignIn,
  onResetPassword,
  onUpdatePassword,
  onBackToViewer,
  onAuthorized,
}) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [localError, setLocalError] = useState('');

  const submit = async () => {
    if (passwordRecovery) {
      if (password.length < 8) {
        setLocalError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Passwords do not match.');
        return;
      }
      setBusy(true);
      setLocalError('');
      setMessage('');
      try {
        await onUpdatePassword(password);
        setMessage('Password updated. Sign in again to continue.');
        setPassword('');
        setConfirmPassword('');
      } catch (error) {
        setLocalError(error?.message || 'Password could not be updated.');
      } finally {
        setBusy(false);
      }
      return;
    }

    const normalizedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setLocalError('Enter a valid email address.');
      return;
    }
    if (!password) {
      setLocalError('Enter your password.');
      return;
    }

    setBusy(true);
    setLocalError('');
    setMessage('');
    try {
      await onSignIn(normalizedEmail, password);
      onAuthorized?.();
    } catch (error) {
      setLocalError(error?.message || 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const sendPasswordReset = async () => {
    const normalizedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setLocalError('Enter a valid email address first.');
      return;
    }

    setBusy(true);
    setLocalError('');
    setMessage('');
    try {
      await onResetPassword(normalizedEmail);
      setMessage('If the address belongs to an account, Supabase will email a password reset link.');
    } catch (error) {
      setLocalError(error?.message || 'A password reset email could not be sent.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: palette.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={[styles.hero, { backgroundColor: palette.primary }]}>
          <View style={styles.logo}><Icon name="droplets" size={34} color="#fff" /></View>
          <Text style={styles.brand}>AquaSense Access</Text>
          <Text style={styles.tagline}>Sign in to access your assigned device</Text>
        </View>
        <View style={[styles.card, { backgroundColor: palette.card }]}>
          <Text style={[styles.title, { color: palette.textStrong }]}>
            {passwordRecovery ? 'Reset account password' : 'Sign in'}
          </Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>
            {passwordRecovery
              ? 'Choose a new password for your account.'
              : 'Your server-managed device assignment determines whether access is read-only Viewer or Admin.'}
          </Text>

          {!isSupabaseConfigured ? (
            <Text style={[styles.message, { color: palette.danger }]}>
              Supabase is not configured. BLE Viewer monitoring remains available, but cloud sign-in is unavailable.
            </Text>
          ) : null}

          {!passwordRecovery ? (
            <>
              <Text style={[styles.label, { color: palette.textStrong }]}>Email</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                editable={!busy && isSupabaseConfigured}
                placeholder="you@example.com"
                placeholderTextColor={palette.mutedText}
                style={[styles.input, { color: palette.textStrong, borderColor: palette.border }]}
                accessibilityLabel="Account email address"
              />
            </>
          ) : null}

          <Text style={[styles.label, { color: palette.textStrong }]}>Password</Text>
          <View style={[styles.passwordRow, { borderColor: palette.border }]}>
            <TextInput
              value={password}
              onChangeText={setPassword}
              autoCapitalize="none"
              autoComplete={passwordRecovery ? 'new-password' : 'current-password'}
              textContentType={passwordRecovery ? 'newPassword' : 'password'}
              secureTextEntry={!showPassword}
              editable={!busy && isSupabaseConfigured}
              placeholder={passwordRecovery ? 'At least 8 characters' : 'Password'}
              placeholderTextColor={palette.mutedText}
              style={[styles.passwordInput, { color: palette.textStrong }]}
              accessibilityLabel="Password"
              onSubmitEditing={() => { void submit(); }}
              returnKeyType="go"
            />
            <Pressable
              onPress={() => setShowPassword((value) => !value)}
              disabled={busy}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
            >
              <Icon name={showPassword ? 'eyeOff' : 'eye'} size={19} color={palette.mutedText} />
            </Pressable>
          </View>
          {passwordRecovery ? (
            <>
              <Text style={[styles.label, { color: palette.textStrong }]}>Confirm new password</Text>
              <TextInput
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                autoCapitalize="none"
                autoComplete="new-password"
                textContentType="newPassword"
                secureTextEntry={!showPassword}
                editable={!busy && isSupabaseConfigured}
                placeholder="Enter your new password again"
                placeholderTextColor={palette.mutedText}
                style={[styles.input, { color: palette.textStrong, borderColor: palette.border }]}
                accessibilityLabel="Confirm new password"
              />
            </>
          ) : null}

          {authError || localError ? (
            <Text style={[styles.message, { color: palette.danger }]}>{localError || authError}</Text>
          ) : null}
          {message ? <Text style={[styles.message, { color: palette.success }]}>{message}</Text> : null}

          <Button
            title={busy ? 'Please wait…' : passwordRecovery ? 'Update password' : 'Sign in'}
            disabled={busy || !isSupabaseConfigured}
            onPress={() => { void submit(); }}
            style={styles.submit}
          />
          {busy ? <ActivityIndicator color={palette.link} style={styles.spinner} /> : null}

          {!passwordRecovery ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy || !isSupabaseConfigured}
              onPress={() => { void sendPasswordReset(); }}
              style={styles.linkButton}
            >
              <Text style={[styles.link, { color: palette.link }]}>Forgot password?</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={onBackToViewer}
            style={styles.linkButton}
          >
            <Text style={[styles.link, { color: palette.mutedText }]}>Back to Viewer</Text>
          </Pressable>
          <Text style={[styles.enrollment, { color: palette.mutedText }]}>
            Accounts and device roles are assigned through trusted administrative processes. Public registration is disabled.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: 18, gap: 18 },
  hero: { borderRadius: 24, minHeight: 180, alignItems: 'center', justifyContent: 'center', padding: 24 },
  logo: { width: 58, height: 58, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  brand: { color: '#fff', fontSize: 26, fontWeight: '700', marginTop: 10 },
  tagline: { color: '#EAF8FF', fontSize: 13, textAlign: 'center', marginTop: 5 },
  card: { borderRadius: 20, padding: 20, elevation: 3, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  title: { fontSize: 22, fontWeight: '700' },
  subtitle: { fontSize: 13, lineHeight: 19, marginTop: 5, marginBottom: 15 },
  label: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  input: { height: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, marginBottom: 14, fontSize: 15 },
  passwordRow: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, marginBottom: 14, flexDirection: 'row', alignItems: 'center' },
  passwordInput: { flex: 1, height: 48, fontSize: 15, paddingVertical: 0 },
  message: { fontSize: 13, lineHeight: 19, marginBottom: 12 },
  submit: { marginTop: 2 },
  spinner: { marginTop: 12 },
  linkButton: { alignItems: 'center', paddingVertical: 12 },
  link: { fontSize: 14, fontWeight: '600' },
  enrollment: { fontSize: 12, lineHeight: 17, textAlign: 'center', marginTop: 4 },
});
