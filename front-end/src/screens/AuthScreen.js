import { useEffect, useState } from 'react';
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
import {
  normalizeEmail,
  normalizeProfileInput,
  validatePassword,
} from '../services/profileValidation';

function getAuthErrorMessage(error, fallback) {
  const message = String(error?.message || '');
  if (/invalid login credentials/i.test(message)) return 'Email or password is incorrect.';
  if (/already registered|already exists|user exists/i.test(message)) {
    return 'An account with this email already exists. Sign in instead.';
  }
  if (/email not confirmed/i.test(message)) return 'Confirm your email using the link Supabase sent, then sign in.';
  if (/invalid email/i.test(message)) return 'Enter a valid email address.';
  if (/too many requests|rate limit/i.test(message)) return 'Too many attempts. Wait a little while, then try again.';
  if (/password.*(weak|short|at least)/i.test(message)) return 'Password must be at least 8 characters and include a letter and a number.';
  return message || fallback;
}

function formatCountdown(seconds) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
  const remainder = (seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}

/** @param {any} props */
export default function AuthScreen({
  authError,
  passwordRecovery = false,
  processing = false,
  processingMessage = 'Verifying device ownership…',
  retrying = false,
  currentUser = null,
  initialMode = 'signIn',
  initialEmail = '',
  initialRecoveryStep = 'none',
  onRetryAccess,
  onSignUp,
  onSignIn,
  onResetPassword,
  onVerifyRecoveryCode,
  onUpdatePassword,
  onSignOut,
  onBack,
  onAuthorized,
  onAccountCreated,
}) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const [email, setEmail] = useState(initialEmail);
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [mode, setMode] = useState(initialMode);
  const [recoveryStep, setRecoveryStep] = useState(initialRecoveryStep);
  const [recoveryExpiresAt, setRecoveryExpiresAt] = useState(0);
  const [resendAvailableAt, setResendAvailableAt] = useState(0);
  const [recoveryNow, setRecoveryNow] = useState(0);
  const [recoveryAttempts, setRecoveryAttempts] = useState(0);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [localError, setLocalError] = useState('');
  const isBusy = busy || processing || retrying;
  const isSettingNewPassword = passwordRecovery || recoveryStep === 'password';
  const recoverySeconds = recoveryExpiresAt
    ? Math.max(0, Math.ceil((recoveryExpiresAt - recoveryNow) / 1000))
    : 0;
  const resendSeconds = resendAvailableAt
    ? Math.max(0, Math.ceil((resendAvailableAt - recoveryNow) / 1000))
    : 0;

  useEffect(() => {
    if (recoveryStep !== 'code') return undefined;
    const timer = setInterval(() => setRecoveryNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [recoveryStep]);

  const sendPasswordReset = async (resend = false) => {
    let normalizedEmail;
    try {
      normalizedEmail = normalizeEmail(email);
    } catch (error) {
      setLocalError(error.message);
      return;
    }
    if (resend && resendSeconds > 0) return;

    setBusy(true);
    setLocalError('');
    setMessage('');
    try {
      if (typeof onResetPassword !== 'function') throw new Error('Password recovery is unavailable.');
      await onResetPassword(normalizedEmail);
      const now = Date.now();
      setRecoveryExpiresAt(now + 10 * 60 * 1000);
      setResendAvailableAt(now + 60 * 1000);
      setRecoveryNow(now);
      setRecoveryAttempts(0);
      setRecoveryCode('');
      setRecoveryStep('code');
      setMessage('If this email belongs to an account, check your inbox for a six-digit recovery code and enter it below.');
    } catch (error) {
      setLocalError(getAuthErrorMessage(error, 'A recovery code could not be sent.'));
    } finally {
      setBusy(false);
    }
  };

  const verifyRecoveryCode = async () => {
    if (!/^\d{6}$/.test(recoveryCode.trim())) {
      setLocalError('Enter the six-digit recovery code.');
      return;
    }
    if (recoverySeconds <= 0) {
      setLocalError('This recovery code has expired. Request a new code.');
      return;
    }
    if (recoveryAttempts >= 5) {
      setLocalError('Maximum code attempts reached. Request a new recovery code when available.');
      return;
    }
    setBusy(true);
    setLocalError('');
    setMessage('');
    try {
      if (typeof onVerifyRecoveryCode !== 'function') throw new Error('Code verification is unavailable.');
      await onVerifyRecoveryCode(normalizeEmail(email), recoveryCode.trim());
      setRecoveryCode('');
      setRecoveryStep('password');
    } catch (error) {
      setRecoveryAttempts((attempts) => attempts + 1);
      setRecoveryCode('');
      setLocalError(/expired|invalid|token/i.test(String(error?.message || ''))
        ? 'The recovery code is invalid or expired. Check the email or request a new code.'
        : getAuthErrorMessage(error, 'The recovery code could not be verified.'));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (passwordUpdated) {
      setPasswordUpdated(false);
      setRecoveryStep('none');
      setMode('signIn');
      setMessage('');
      setLocalError('');
      return;
    }

    if (isSettingNewPassword) {
      try {
        validatePassword(password);
      } catch (error) {
        setLocalError(error.message);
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
        setPasswordUpdated(true);
        setPassword('');
        setConfirmPassword('');
        setRecoveryStep('complete');
      } catch (error) {
        setLocalError(getAuthErrorMessage(error, 'Password could not be updated.'));
      } finally {
        setBusy(false);
      }
      return;
    }

    let normalizedEmail;
    try {
      normalizedEmail = normalizeEmail(email);
    } catch (error) {
      setLocalError(error.message);
      return;
    }

    if (mode === 'signUp') {
      let profile;
      try {
        profile = normalizeProfileInput({ fullName });
        validatePassword(password);
      } catch (error) {
        setLocalError(error.message);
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
        if (typeof onSignUp !== 'function') throw new Error('Account registration is unavailable.');
        const result = await onSignUp(
          normalizedEmail,
          password,
          profile.full_name,
        );
        if (Array.isArray(result?.user?.identities) && result.user.identities.length === 0) {
          setMode('signIn');
          setPassword('');
          setConfirmPassword('');
          setLocalError('An account with this email already exists. Sign in instead.');
          return;
        }

        setMessage(result?.session
          ? 'Account created. You can register a device later from Monitoring or Settings.'
          : 'Account created. Verify your email, then sign in. You can register a device later.');
        setPassword('');
        setConfirmPassword('');
        if (result?.session) {
          await onAccountCreated?.(result);
        } else {
          setMode('signIn');
        }
      } catch (error) {
        setLocalError(getAuthErrorMessage(error, 'Account registration failed.'));
      } finally {
        setBusy(false);
      }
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
      const result = await onSignIn(normalizedEmail, password);
      await onAuthorized?.(result);
    } catch (error) {
      setLocalError(getAuthErrorMessage(error, 'Sign-in failed.'));
    } finally {
      setBusy(false);
    }
  };

  const title = passwordUpdated
    ? 'Password updated'
    : isSettingNewPassword
      ? 'Set a new password'
      : recoveryStep === 'email'
        ? 'Recover your password'
        : recoveryStep === 'code'
          ? 'Enter recovery code'
          : mode === 'signUp'
            ? 'Create account'
            : 'Sign in';
  const subtitle = passwordUpdated
    ? 'Your account password has been changed.'
    : isSettingNewPassword
      ? 'Choose a new password for your account.'
      : recoveryStep === 'email'
        ? 'We’ll email a one-time code if this address belongs to an account.'
        : recoveryStep === 'code'
          ? 'Enter the six-digit code from your email. It expires in 10 minutes.'
          : mode === 'signUp'
            ? 'Create your account now. Device registration is optional.'
            : 'Sign in to continue to AquaSense.';
  const buttonTitle = isBusy
    ? 'Please wait…'
    : passwordUpdated
      ? 'Back to Login'
      : isSettingNewPassword
        ? 'Update password'
        : recoveryStep === 'email'
          ? 'Send recovery code'
          : recoveryStep === 'code'
            ? 'Verify recovery code'
            : mode === 'signUp'
              ? 'Create Account'
              : 'Login';

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: palette.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={[styles.hero, { backgroundColor: palette.brandSurface }]}>
          <View style={[styles.logo, {
            backgroundColor: dark ? palette.navBg : 'rgba(255,255,255,0.18)',
            borderColor: dark ? palette.border : 'transparent',
          }]}><Icon name="droplets" size={34} color={palette.brandText} /></View>
          <Text style={[styles.brand, { color: palette.brandText }]}>AquaSense Account</Text>
          <Text style={[styles.tagline, { color: palette.brandSubtext }]}>Personal water monitoring</Text>
        </View>
        <View style={[
          styles.card,
          !dark && styles.cardLightShadow,
          { backgroundColor: palette.card, borderColor: palette.border, borderWidth: dark ? StyleSheet.hairlineWidth : 0 },
        ]}>
          <Text style={[styles.title, { color: palette.textStrong }]}>{title}</Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>{subtitle}</Text>

          {!isSupabaseConfigured ? (
            <Text style={[styles.message, { color: palette.danger }]}>
              Supabase is not configured. Account registration, login, and cloud device access are unavailable.
            </Text>
          ) : null}

          {!passwordUpdated && !isSettingNewPassword ? (
            <>
              {mode === 'signUp' && recoveryStep === 'none' ? (
                <>
                  <Text style={[styles.label, { color: palette.textStrong }]}>Full Name</Text>
                  <TextInput
                    value={fullName}
                    onChangeText={setFullName}
                    autoComplete="name"
                    textContentType="name"
                    editable={!isBusy && isSupabaseConfigured}
                    placeholder="Full name"
                    placeholderTextColor={palette.mutedText}
                    style={[styles.input, { color: palette.textStrong, borderColor: palette.border }]}
                    accessibilityLabel="Full name"
                  />
                </>
              ) : null}
              <Text style={[styles.label, { color: palette.textStrong }]}>Email Address</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                editable={!isBusy && isSupabaseConfigured && recoveryStep !== 'code'}
                placeholder="you@example.com"
                placeholderTextColor={palette.mutedText}
                style={[styles.input, { color: palette.textStrong, borderColor: palette.border }]}
                accessibilityLabel="Account email address"
              />
            </>
          ) : null}

          {recoveryStep === 'code' && !passwordRecovery ? (
            <>
              <Text style={[styles.codeHelp, { color: palette.mutedText }]}>
                Code expires in {formatCountdown(recoverySeconds)}. {recoveryAttempts}/5 attempts used.
              </Text>
              <Text style={[styles.label, { color: palette.textStrong }]}>Six-digit recovery code</Text>
              <TextInput
                value={recoveryCode}
                onChangeText={(value) => setRecoveryCode(value.replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                maxLength={6}
                editable={!isBusy && isSupabaseConfigured && recoverySeconds > 0 && recoveryAttempts < 5}
                placeholder="000000"
                placeholderTextColor={palette.mutedText}
                style={[styles.input, styles.codeInput, { color: palette.textStrong, borderColor: palette.border }]}
                accessibilityLabel="Six-digit recovery code"
              />
            </>
          ) : null}

          {!passwordUpdated && (isSettingNewPassword || (recoveryStep === 'none' && mode !== 'signIn')) ? (
            <>
              <Text style={[styles.label, { color: palette.textStrong }]}>Password</Text>
              <View style={[styles.passwordRow, { borderColor: palette.border }]}>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  autoCapitalize="none"
                  autoComplete={isSettingNewPassword || mode === 'signUp' ? 'new-password' : 'current-password'}
                  textContentType={isSettingNewPassword || mode === 'signUp' ? 'newPassword' : 'password'}
                  secureTextEntry={!showPassword}
                  editable={!isBusy && isSupabaseConfigured}
                  placeholder={isSettingNewPassword || mode === 'signUp' ? 'At least 8 characters' : 'Password'}
                  placeholderTextColor={palette.mutedText}
                  style={[styles.passwordInput, { color: palette.textStrong }]}
                  accessibilityLabel="Password"
                  onSubmitEditing={() => { void submit(); }}
                  returnKeyType="go"
                />
                <Pressable
                  onPress={() => setShowPassword((value) => !value)}
                  disabled={isBusy}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                >
                  <Icon name={showPassword ? 'eyeOff' : 'eye'} size={19} color={palette.mutedText} />
                </Pressable>
              </View>
              <Text style={[styles.passwordHint, { color: palette.mutedText }]}>
                Use at least 8 characters, including a letter and a number.
              </Text>
              <Text style={[styles.label, { color: palette.textStrong }]}>
                {isSettingNewPassword ? 'Confirm new password' : 'Confirm Password'}
              </Text>
              <TextInput
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                autoCapitalize="none"
                autoComplete="new-password"
                textContentType="newPassword"
                secureTextEntry={!showPassword}
                editable={!isBusy && isSupabaseConfigured}
                placeholder="Enter your password again"
                placeholderTextColor={palette.mutedText}
                style={[styles.input, { color: palette.textStrong, borderColor: palette.border }]}
                accessibilityLabel="Confirm password"
              />
            </>
          ) : null}

          {!passwordUpdated && recoveryStep === 'none' && mode === 'signIn' && !isSettingNewPassword ? (
            <>
              <Text style={[styles.label, { color: palette.textStrong }]}>Password</Text>
              <View style={[styles.passwordRow, { borderColor: palette.border }]}>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  autoCapitalize="none"
                  autoComplete="current-password"
                  textContentType="password"
                  secureTextEntry={!showPassword}
                  editable={!isBusy && isSupabaseConfigured}
                  placeholder="Password"
                  placeholderTextColor={palette.mutedText}
                  style={[styles.passwordInput, { color: palette.textStrong }]}
                  accessibilityLabel="Password"
                  onSubmitEditing={() => { void submit(); }}
                  returnKeyType="go"
                />
                <Pressable
                  onPress={() => setShowPassword((value) => !value)}
                  disabled={isBusy}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                >
                  <Icon name={showPassword ? 'eyeOff' : 'eye'} size={19} color={palette.mutedText} />
                </Pressable>
              </View>
            </>
          ) : null}

          {localError || (!passwordUpdated && recoveryStep === 'none' && authError) ? (
            <Text accessibilityRole="alert" style={[styles.message, { color: palette.danger }]}>
              {localError || authError}
            </Text>
          ) : null}
          {message ? <Text style={[styles.message, { color: palette.success }]}>{message}</Text> : null}
          {currentUser && onRetryAccess ? (
            <Button
              title={retrying ? 'Checking access…' : 'Retry access verification'}
              variant="ghost"
              disabled={isBusy}
              onPress={() => { void onRetryAccess(); }}
              style={styles.retry}
            />
          ) : null}
          {processing ? (
            <Text style={[styles.message, { color: palette.mutedText }]}>{processingMessage}</Text>
          ) : null}

          <Button
            title={buttonTitle}
            disabled={
              isBusy
              || !isSupabaseConfigured
              || (recoveryStep === 'code' && (recoverySeconds <= 0 || recoveryAttempts >= 5))
            }
            onPress={() => {
              if (passwordUpdated) {
                void submit();
              } else if (recoveryStep === 'email') {
                void sendPasswordReset();
              } else if (recoveryStep === 'code') {
                void verifyRecoveryCode();
              } else {
                void submit();
              }
            }}
            style={styles.submit}
          />
          {isBusy ? <ActivityIndicator color={palette.link} style={styles.spinner} /> : null}

          {!passwordUpdated && recoveryStep === 'code' && !passwordRecovery ? (
            <Pressable
              accessibilityRole="button"
              disabled={isBusy || resendSeconds > 0 || !isSupabaseConfigured}
              onPress={() => { void sendPasswordReset(true); }}
              style={styles.linkButton}
            >
              <Text style={[styles.link, { color: resendSeconds > 0 ? palette.mutedText : palette.link }]}>
                {resendSeconds > 0 ? `Resend code in ${formatCountdown(resendSeconds)}` : 'Resend recovery code'}
              </Text>
            </Pressable>
          ) : null}
          {!passwordUpdated && recoveryStep === 'none' && mode === 'signIn' && !passwordRecovery ? (
            <Pressable
              accessibilityRole="button"
              disabled={isBusy || !isSupabaseConfigured}
              onPress={() => {
                setRecoveryStep('email');
                setPassword('');
                setConfirmPassword('');
                setLocalError('');
                setMessage('');
              }}
              style={styles.linkButton}
            >
              <Text style={[styles.link, { color: palette.link }]}>Forgot password?</Text>
            </Pressable>
          ) : null}
          {!passwordUpdated && recoveryStep === 'none' && !passwordRecovery ? (
            <Pressable
              accessibilityRole="button"
              disabled={isBusy || !isSupabaseConfigured}
              onPress={() => {
                setMode((current) => current === 'signIn' ? 'signUp' : 'signIn');
                setPassword('');
                setConfirmPassword('');
                setLocalError('');
                setMessage('');
              }}
              style={styles.linkButton}
            >
              <Text style={[styles.link, { color: palette.link }]}>
                {mode === 'signIn' ? 'Don’t have an account? Register Device' : 'Already have an account? Login'}
              </Text>
            </Pressable>
          ) : null}
          {!passwordUpdated && recoveryStep !== 'none' && !passwordRecovery ? (
            <Pressable
              accessibilityRole="button"
              disabled={isBusy}
              onPress={() => {
                setRecoveryStep('none');
                setRecoveryCode('');
                setLocalError('');
                setMessage('');
              }}
              style={styles.linkButton}
            >
              <Text style={[styles.link, { color: palette.link }]}>Back to Login</Text>
            </Pressable>
          ) : null}
          {currentUser && onSignOut ? (
            <Pressable
              accessibilityRole="button"
              disabled={isBusy}
              onPress={async () => {
                setBusy(true);
                setLocalError('');
                try {
                  await onSignOut();
                  setMessage('Signed out.');
                } catch (error) {
                  setLocalError(getAuthErrorMessage(error, 'Sign out failed.'));
                } finally {
                  setBusy(false);
                }
              }}
              style={styles.linkButton}
            >
              <Text style={[styles.link, { color: palette.mutedText }]}>Sign out to use another account</Text>
            </Pressable>
          ) : null}
          {!passwordUpdated ? (
            <Pressable
              accessibilityRole="button"
              disabled={isBusy}
              onPress={onBack}
              style={styles.linkButton}
            >
              <Text style={[styles.link, { color: palette.mutedText }]}>Back</Text>
            </Pressable>
          ) : null}
          <Text style={[styles.enrollment, { color: palette.mutedText }]}>
            Device ownership is granted only after physical pairing and server verification.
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
  logo: { width: 58, height: 58, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  brand: { fontSize: 26, fontWeight: '700', marginTop: 10 },
  tagline: { fontSize: 13, textAlign: 'center', marginTop: 5 },
  card: { borderRadius: 20, padding: 20 },
  cardLightShadow: { elevation: 3, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  title: { fontSize: 22, fontWeight: '700' },
  subtitle: { fontSize: 13, lineHeight: 19, marginTop: 5, marginBottom: 15 },
  label: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  input: { height: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, marginBottom: 14, fontSize: 15 },
  codeInput: { fontSize: 22, fontWeight: '700', letterSpacing: 8, textAlign: 'center' },
  codeHelp: { fontSize: 12, marginBottom: 12 },
  passwordRow: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, marginBottom: 6, flexDirection: 'row', alignItems: 'center' },
  passwordInput: { flex: 1, height: 48, fontSize: 15, paddingVertical: 0 },
  passwordHint: { fontSize: 11, lineHeight: 16, marginBottom: 13 },
  message: { fontSize: 13, lineHeight: 19, marginBottom: 12 },
  submit: { marginTop: 2 },
  retry: { marginBottom: 12 },
  spinner: { marginTop: 12 },
  linkButton: { alignItems: 'center', paddingVertical: 12 },
  link: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  enrollment: { fontSize: 12, lineHeight: 17, textAlign: 'center', marginTop: 4 },
});
