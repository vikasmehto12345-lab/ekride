import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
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
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react-native';
import { type AuthSessionResponse } from '@ekride/shared';
import {
  ApiClientError,
  firebaseLogin,
  getGoogleMobileAuthUrl,
} from '../services/api';

WebBrowser.maybeCompleteAuthSession();

interface AuthScreenProps {
  onAuthenticated: (session: AuthSessionResponse) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(22)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 420, useNativeDriver: true }),
      Animated.spring(slideAnim, { toValue: 0, friction: 7, useNativeDriver: true }),
    ]).start();
  }, [fadeAnim, slideAnim]);

  const launchFirebaseAuth = async (mode: 'choose' | 'phone') => {
    setError(null);
    setInfoMessage(null);

    let fullPhoneParam: string | undefined;
    if (mode === 'phone') {
      const cleanedPhone = phone.replace(/[^0-9]/g, '');
      if (cleanedPhone.length > 0 && cleanedPhone.length < 7) {
        setError('Enter a valid 10-digit mobile number or leave blank to enter on Firebase screen.');
        return;
      }
      if (cleanedPhone.length >= 7) {
        const prefix = countryCode.trim().startsWith('+') ? countryCode.trim() : `+${countryCode.trim()}`;
        fullPhoneParam = `${prefix}${cleanedPhone}`;
      }
      setPhoneLoading(true);
    } else {
      setGoogleLoading(true);
    }

    try {
      const redirectUri = 'ekride://auth';
      const authUrl = getGoogleMobileAuthUrl(redirectUri, mode, fullPhoneParam);
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
      if (result.type === 'success' && result.url) {
        const queryPart = result.url.split('?')[1] ?? '';
        const params = new URLSearchParams(queryPart);
        const idToken = params.get('idToken');
        if (!idToken) {
          throw new Error('Firebase Sign-In did not return a verification token.');
        }
        const session = await firebaseLogin(idToken, fullName.trim() || undefined);
        onAuthenticated(session);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Firebase Sign-In failed'
      );
    } finally {
      setPhoneLoading(false);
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
          <Text style={styles.cardTitle}>Sign Up / Sign In</Text>
          <Text style={styles.cardDescription}>
            Continue with Google or verify via Firebase Phone Auth (SMS OTP).
          </Text>

          <TouchableOpacity
            style={[styles.googleButton, googleLoading && styles.disabledButton]}
            onPress={() => void launchFirebaseAuth('choose')}
            disabled={googleLoading || phoneLoading}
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
            <Text style={styles.dividerText}>OR FIREBASE PHONE AUTH</Text>
            <View style={styles.dividerLine} />
          </View>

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
            style={[styles.primaryButton, phoneLoading && styles.disabledButton]}
            onPress={() => void launchFirebaseAuth('phone')}
            disabled={phoneLoading || googleLoading}
          >
            {phoneLoading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Text style={styles.primaryButtonText}>Continue with Firebase Phone OTP</Text>
                <ArrowRight size={18} color="#FFFFFF" />
              </>
            )}
          </TouchableOpacity>
        </Animated.View>

        <Text style={styles.securityNote}>
          Secured by Firebase Authentication & Expo SecureStore.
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
  primaryButton: {
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 14,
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
  },
  infoText: {
    color: '#065F46',
    fontSize: 13,
    fontWeight: '600',
  },
  securityNote: {
    textAlign: 'center',
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 18,
  },
});
