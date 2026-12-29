import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import {
  ArrowRight,
  KeyRound,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react-native';
import { sendOtpSchema, verifyOtpSchema, type AuthSessionResponse } from '@ekride/shared';
import {
  ApiClientError,
  firebaseLogin,
  getGoogleMobileAuthUrl,
  sendOtp,
  verifyOtp,
} from '../services/api';

WebBrowser.maybeCompleteAuthSession();

interface AuthScreenProps {
  onAuthenticated: (session: AuthSessionResponse) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [otp, setOtp] = useState('');
  const [channel, setChannel] = useState<'whatsapp' | 'sms'>('whatsapp');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [whatsappDeepLink, setWhatsappDeepLink] = useState<string | null>(null);
  const [resendSeconds, setResendSeconds] = useState(0);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(22)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 420, useNativeDriver: true }),
      Animated.spring(slideAnim, { toValue: 0, friction: 7, useNativeDriver: true }),
    ]).start();
  }, [fadeAnim, slideAnim]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = setInterval(() => {
      setResendSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendSeconds]);

  const handleSendOtp = async () => {
    setError(null);
    setInfoMessage(null);
    setWhatsappDeepLink(null);

    const parsed = sendOtpSchema.safeParse({
      countryCode: countryCode.trim(),
      phone: phone.trim(),
      role: 'customer',
      channel,
    });

    if (!parsed.success) {
      setError(parsed.error.errors[0]?.message ?? 'Enter a valid mobile number');
      return;
    }

    setLoading(true);
    try {
      const res = await sendOtp(parsed.data);
      setStep('otp');
      setResendSeconds(30);
      if (res.whatsappDeepLink) {
        setWhatsappDeepLink(res.whatsappDeepLink);
      }
      if (channel === 'whatsapp') {
        if (res.whatsappDispatched) {
          setInfoMessage(`WhatsApp OTP sent to ${parsed.data.countryCode} ${parsed.data.phone}`);
        } else if (res.whatsappOtp || res.devOtp) {
          const code = res.whatsappOtp ?? res.devOtp;
          setInfoMessage(
            `WhatsApp OTP ready for ${parsed.data.countryCode} ${parsed.data.phone}: ${code}`
          );
        } else {
          setInfoMessage(`WhatsApp OTP ready for ${parsed.data.countryCode} ${parsed.data.phone}`);
        }
      } else {
        setInfoMessage(
          res.devOtp
            ? `OTP sent to ${parsed.data.countryCode} ${parsed.data.phone} (Dev OTP: ${res.devOtp})`
            : `OTP sent to ${parsed.data.countryCode} ${parsed.data.phone}`
        );
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to send OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError(null);
    const parsed = verifyOtpSchema.safeParse({
      countryCode: countryCode.trim(),
      phone: phone.trim(),
      otp: otp.trim(),
      role: 'customer',
      fullName: fullName.trim() || undefined,
      deviceId: `ekride-customer-${Platform.OS}`,
    });

    if (!parsed.success) {
      setError(parsed.error.errors[0]?.message ?? 'Enter a valid 4-6 digit OTP');
      return;
    }

    setLoading(true);
    try {
      const session = await verifyOtp(parsed.data);
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'OTP verification failed');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfoMessage(null);
    setGoogleLoading(true);
    try {
      const redirectUri = 'ekride://auth';
      const authUrl = getGoogleMobileAuthUrl(redirectUri);
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
      if (result.type === 'success' && result.url) {
        const queryPart = result.url.split('?')[1] ?? '';
        const params = new URLSearchParams(queryPart);
        const idToken = params.get('idToken');
        if (!idToken) {
          throw new Error('Google Sign-In did not return an ID token.');
        }
        const session = await firebaseLogin(idToken);
        onAuthenticated(session);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Google Sign-In failed'
      );
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <Animated.View
          style={[
            styles.brandHeader,
            { opacity: fadeAnim, transform: [{ translateY: slideAnim }] },
          ]}
        >
          <View style={styles.logoBadge}>
            <ShieldCheck size={28} color="#FFFFFF" />
          </View>
          <Text style={styles.brandTitle}>Ekride</Text>
          <Text style={styles.brandSubtitle}>
            Bike Taxi, Auto, Cab, Hyperlocal Parcel & Mini-Trucks
          </Text>
        </Animated.View>

        <Animated.View
          style={[
            styles.card,
            { opacity: fadeAnim, transform: [{ translateY: slideAnim }] },
          ]}
        >
          <Text style={styles.cardTitle}>
            {step === 'phone' ? 'Sign Up / Sign In' : 'Verify OTP'}
          </Text>
          <Text style={styles.cardDescription}>
            {step === 'phone'
              ? 'Use Google Sign-Up or receive an instant OTP on WhatsApp / Phone.'
              : `Enter the verification code sent via ${channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} to ${countryCode} ${phone}`}
          </Text>

          {step === 'phone' ? (
            <>
              <TouchableOpacity
                style={[styles.googleButton, googleLoading && styles.disabledButton]}
                onPress={handleGoogleSignIn}
                disabled={googleLoading || loading}
              >
                {googleLoading ? (
                  <ActivityIndicator color="#0F172A" />
                ) : (
                  <>
                    <View style={styles.googleIconBadge}>
                      <Text style={styles.googleIconText}>G</Text>
                    </View>
                    <Text style={styles.googleButtonText}>Continue with Google</Text>
                  </>
                )}
              </TouchableOpacity>

              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>OR USE OTP</Text>
                <View style={styles.dividerLine} />
              </View>

              <View style={styles.channelRow}>
                <TouchableOpacity
                  style={[
                    styles.channelPill,
                    channel === 'whatsapp' && styles.channelPillWhatsappActive,
                  ]}
                  onPress={() => setChannel('whatsapp')}
                >
                  <MessageCircle
                    size={15}
                    color={channel === 'whatsapp' ? '#FFFFFF' : '#15803D'}
                  />
                  <Text
                    style={[
                      styles.channelPillText,
                      channel === 'whatsapp' && styles.channelPillTextActive,
                    ]}
                  >
                    WhatsApp OTP
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.channelPill,
                    channel === 'sms' && styles.channelPillSmsActive,
                  ]}
                  onPress={() => setChannel('sms')}
                >
                  <Smartphone size={15} color={channel === 'sms' ? '#FFFFFF' : '#2563EB'} />
                  <Text
                    style={[
                      styles.channelPillText,
                      channel === 'sms' && styles.channelPillTextActive,
                    ]}
                  >
                    Phone OTP
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          ) : null}

          {error ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {infoMessage ? (
            <View style={styles.infoBanner}>
              <Text style={styles.infoText}>{infoMessage}</Text>
              {whatsappDeepLink ? (
                <TouchableOpacity
                  style={styles.waOpenBtn}
                  onPress={() => void Linking.openURL(whatsappDeepLink)}
                >
                  <MessageCircle size={14} color="#FFFFFF" />
                  <Text style={styles.waOpenBtnText}>Open in WhatsApp</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {step === 'phone' ? (
            <>
              <Text style={styles.inputLabel}>Full Name (for new account)</Text>
              <View style={styles.nameInputWrap}>
                <User size={17} color="#64748B" />
                <TextInput
                  style={styles.phoneInput}
                  value={fullName}
                  onChangeText={setFullName}
                  placeholder="Your Name (optional)"
                />
              </View>

              <Text style={styles.inputLabel}>Mobile Number</Text>
              <View style={styles.phoneRow}>
                <TextInput
                  style={styles.countryInput}
                  value={countryCode}
                  onChangeText={setCountryCode}
                  placeholder="+91"
                  keyboardType="phone-pad"
                  maxLength={5}
                />
                <View style={styles.phoneInputWrap}>
                  <Smartphone size={18} color="#64748B" />
                  <TextInput
                    style={styles.phoneInput}
                    value={phone}
                    onChangeText={(text) => setPhone(text.replace(/[^0-9]/g, ''))}
                    placeholder="9876543210"
                    keyboardType="number-pad"
                    maxLength={15}
                  />
                </View>
              </View>

              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  channel === 'whatsapp' && styles.whatsappButton,
                  loading && styles.disabledButton,
                ]}
                onPress={handleSendOtp}
                disabled={loading || googleLoading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <Text style={styles.primaryButtonText}>
                      {channel === 'whatsapp' ? 'Send WhatsApp OTP' : 'Send SMS OTP'}
                    </Text>
                    <ArrowRight size={18} color="#FFFFFF" />
                  </>
                )}
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.inputLabel}>6-Digit OTP</Text>
              <View style={styles.otpInputWrap}>
                <KeyRound size={18} color="#64748B" />
                <TextInput
                  style={styles.otpInput}
                  value={otp}
                  onChangeText={(text) => setOtp(text.replace(/[^0-9]/g, ''))}
                  placeholder="123456"
                  keyboardType="number-pad"
                  maxLength={6}
                  autoFocus
                />
              </View>

              <TouchableOpacity
                style={[styles.primaryButton, loading && styles.disabledButton]}
                onPress={handleVerifyOtp}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <Text style={styles.primaryButtonText}>Verify & Continue</Text>
                    <ArrowRight size={18} color="#FFFFFF" />
                  </>
                )}
              </TouchableOpacity>

              <View style={styles.secondaryActionsRow}>
                <TouchableOpacity
                  onPress={() => {
                    setStep('phone');
                    setOtp('');
                    setError(null);
                    setWhatsappDeepLink(null);
                  }}
                >
                  <Text style={styles.linkText}>Change Number</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleSendOtp}
                  disabled={resendSeconds > 0 || loading}
                  style={styles.resendBtn}
                >
                  <RefreshCw size={14} color={resendSeconds > 0 ? '#94A3B8' : '#2563EB'} />
                  <Text style={[styles.linkText, resendSeconds > 0 && styles.disabledLink]}>
                    {resendSeconds > 0 ? `Resend in ${resendSeconds}s` : 'Resend OTP'}
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </Animated.View>

        <Text style={styles.securityNote}>
          Auth tokens are encrypted on-device using Expo SecureStore.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  brandHeader: {
    alignItems: 'center',
    marginBottom: 22,
  },
  logoBadge: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    shadowColor: '#2563EB',
    shadowOpacity: 0.25,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 12,
    elevation: 4,
  },
  brandTitle: {
    fontSize: 30,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.5,
  },
  brandSubtitle: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
    elevation: 3,
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0F172A',
  },
  cardDescription: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 6,
    marginBottom: 16,
    lineHeight: 19,
  },
  googleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 13,
  },
  googleIconBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleIconText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  googleButtonText: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '700',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 14,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#E2E8F0',
  },
  dividerText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
    letterSpacing: 0.8,
  },
  channelRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  channelPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  channelPillWhatsappActive: {
    backgroundColor: '#16A34A',
    borderColor: '#16A34A',
  },
  channelPillSmsActive: {
    backgroundColor: '#2563EB',
    borderColor: '#2563EB',
  },
  channelPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  channelPillTextActive: {
    color: '#FFFFFF',
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginBottom: 6,
  },
  nameInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: '#F8FAFC',
    marginBottom: 12,
  },
  phoneRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  countryInput: {
    width: 68,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
    textAlign: 'center',
    backgroundColor: '#F8FAFC',
  },
  phoneInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: '#F8FAFC',
  },
  phoneInput: {
    flex: 1,
    paddingVertical: 12,
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
  },
  otpInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    backgroundColor: '#F8FAFC',
    marginBottom: 16,
  },
  otpInput: {
    flex: 1,
    paddingVertical: 12,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 6,
    color: '#0F172A',
  },
  primaryButton: {
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  whatsappButton: {
    backgroundColor: '#16A34A',
  },
  disabledButton: {
    opacity: 0.65,
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryActionsRow: {
    marginTop: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  resendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#2563EB',
  },
  disabledLink: {
    color: '#94A3B8',
  },
  errorBanner: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  errorText: {
    color: '#B91C1C',
    fontSize: 13,
    fontWeight: '500',
  },
  infoBanner: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
    gap: 8,
  },
  infoText: {
    color: '#065F46',
    fontSize: 13,
    fontWeight: '600',
  },
  waOpenBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#16A34A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  waOpenBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  securityNote: {
    textAlign: 'center',
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 18,
  },
});
