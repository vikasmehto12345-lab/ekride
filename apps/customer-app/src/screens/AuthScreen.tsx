import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { ShieldCheck, Smartphone, KeyRound, ArrowRight, RefreshCw } from 'lucide-react-native';
import { sendOtpSchema, verifyOtpSchema, type AuthSessionResponse } from '@ekride/shared';
import { ApiClientError, sendOtp, verifyOtp } from '../services/api';

interface AuthScreenProps {
  onAuthenticated: (session: AuthSessionResponse) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [resendSeconds, setResendSeconds] = useState(0);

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

    const parsed = sendOtpSchema.safeParse({
      countryCode: countryCode.trim(),
      phone: phone.trim(),
      role: 'customer',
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
      setInfoMessage(
        res.devOtp
          ? `OTP sent to ${parsed.data.countryCode} ${parsed.data.phone} (Dev OTP: ${res.devOtp})`
          : `OTP sent to ${parsed.data.countryCode} ${parsed.data.phone}`
      );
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

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.brandHeader}>
          <View style={styles.logoBadge}>
            <ShieldCheck size={28} color="#FFFFFF" />
          </View>
          <Text style={styles.brandTitle}>Ekride</Text>
          <Text style={styles.brandSubtitle}>
            Bike Taxi, Auto, Cab, Hyperlocal Parcel & Mini-Trucks
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            {step === 'phone' ? 'Sign in with Phone' : 'Verify One-Time Password'}
          </Text>
          <Text style={styles.cardDescription}>
            {step === 'phone'
              ? 'Enter your mobile number to receive a fast SMS verification code.'
              : `Enter the verification code sent to ${countryCode} ${phone}`}
          </Text>

          {error ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {infoMessage ? (
            <View style={styles.infoBanner}>
              <Text style={styles.infoText}>{infoMessage}</Text>
            </View>
          ) : null}

          {step === 'phone' ? (
            <>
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
                style={[styles.primaryButton, loading && styles.disabledButton]}
                onPress={handleSendOtp}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <Text style={styles.primaryButtonText}>Send OTP</Text>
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
        </View>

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
    marginBottom: 28,
  },
  logoBadge: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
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
    padding: 22,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOpacity: 0.05,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
    elevation: 2,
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
    marginBottom: 18,
    lineHeight: 19,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  phoneRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 18,
  },
  countryInput: {
    width: 72,
    height: 50,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '600',
    color: '#0F172A',
  },
  phoneInputWrap: {
    flex: 1,
    height: 50,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  phoneInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
    color: '#0F172A',
  },
  otpInputWrap: {
    height: 52,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 18,
  },
  otpInput: {
    flex: 1,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 4,
    color: '#0F172A',
  },
  primaryButton: {
    height: 50,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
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
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  infoText: {
    color: '#1D4ED8',
    fontSize: 13,
    fontWeight: '500',
  },
  securityNote: {
    textAlign: 'center',
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 18,
  },
});
