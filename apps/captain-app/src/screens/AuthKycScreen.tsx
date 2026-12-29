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
  CheckCircle2,
  FileCheck,
  KeyRound,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UploadCloud,
  User,
} from 'lucide-react-native';
import {
  KYC_DOC_TYPES,
  kycUploadSchema,
  sendOtpSchema,
  verifyOtpSchema,
  type AuthSessionResponse,
  type AuthUser,
  type CaptainKycDocument,
  type KycDocType,
} from '@ekride/shared';
import {
  ApiClientError,
  firebaseLogin,
  getGoogleMobileAuthUrl,
  sendOtp,
  uploadKycDocument,
  verifyOtp,
} from '../services/api';

WebBrowser.maybeCompleteAuthSession();

interface AuthKycScreenProps {
  currentUser: AuthUser | null;
  onAuthenticated: (session: AuthSessionResponse) => void;
  onProceedToDashboard: () => void;
}

const REQUIRED_KYC_DOCS: { type: KycDocType; label: string; sampleNumber: string }[] = [
  { type: 'driving_license', label: 'Driving License', sampleNumber: 'KA01-20230012345' },
  { type: 'vehicle_rc', label: 'Vehicle RC', sampleNumber: 'KA01AB1234' },
  { type: 'aadhaar_or_id', label: 'Aadhaar / Gov ID', sampleNumber: '4589-1204-7788' },
  { type: 'profile_selfie', label: 'Profile Selfie', sampleNumber: '' },
];

const MIME_TYPES: ('image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf')[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
];

export function AuthKycScreen({
  currentUser,
  onAuthenticated,
  onProceedToDashboard,
}: AuthKycScreenProps) {
  // Auth state
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [otp, setOtp] = useState('');
  const [channel, setChannel] = useState<'whatsapp' | 'sms'>('whatsapp');
  const [authStep, setAuthStep] = useState<'phone' | 'otp'>('phone');
  const [resendSeconds, setResendSeconds] = useState(0);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [whatsappDeepLink, setWhatsappDeepLink] = useState<string | null>(null);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(20)).current;

  // KYC Upload state
  const [selectedDocType, setSelectedDocType] = useState<KycDocType>('driving_license');
  const [docNumber, setDocNumber] = useState('');
  const [fileKey, setFileKey] = useState('kyc/captain/driving_license_01.jpg');
  const [mimeType, setMimeType] =
    useState<'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'>('image/jpeg');
  const [expiresAt, setExpiresAt] = useState('');
  const [uploadedDocs, setUploadedDocs] = useState<Record<string, CaptainKycDocument>>({});

  // Shared UI state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }),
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

  const handleSelectDocType = (docType: KycDocType) => {
    setSelectedDocType(docType);
    const meta = REQUIRED_KYC_DOCS.find((d) => d.type === docType);
    setDocNumber(meta?.sampleNumber ?? '');
    setFileKey(`kyc/captain/${docType}_${Date.now().toString().slice(-5)}.jpg`);
    setError(null);
  };

  const handleSendOtp = async () => {
    setError(null);
    setInfoMessage(null);
    setWhatsappDeepLink(null);

    const parsed = sendOtpSchema.safeParse({
      countryCode: countryCode.trim(),
      phone: phone.trim(),
      role: 'captain',
      channel,
    });

    if (!parsed.success) {
      setError(parsed.error.errors[0]?.message ?? 'Enter a valid mobile number');
      return;
    }

    setLoading(true);
    try {
      const res = await sendOtp(parsed.data);
      setAuthStep('otp');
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
      role: 'captain',
      fullName: fullName.trim() || undefined,
      deviceId: `ekride-captain-${Platform.OS}`,
    });

    if (!parsed.success) {
      setError(parsed.error.errors[0]?.message ?? 'Enter a valid 4-6 digit OTP');
      return;
    }

    setLoading(true);
    try {
      const session = await verifyOtp(parsed.data);
      setInfoMessage('Signed in as Captain! Complete KYC upload or proceed to Duty Dashboard.');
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
      const redirectUri = 'ekride-captain://auth';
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
        setInfoMessage('Signed in as Captain with Google!');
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

  const handleUploadKyc = async () => {
    setError(null);
    setInfoMessage(null);

    const parsed = kycUploadSchema.safeParse({
      docType: selectedDocType,
      docNumber: docNumber.trim() || undefined,
      fileKey: fileKey.trim(),
      mimeType,
      expiresAt: expiresAt.trim() || undefined,
    });

    if (!parsed.success) {
      setError(parsed.error.errors[0]?.message ?? 'Please fill valid KYC document details');
      return;
    }

    setLoading(true);
    try {
      const doc = await uploadKycDocument(parsed.data);
      setUploadedDocs((prev) => ({ ...prev, [doc.docType]: doc }));
      setInfoMessage(
        `${selectedDocType.replace(/_/g, ' ')} uploaded (status: ${doc.status.toUpperCase()})`
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'KYC upload failed');
    } finally {
      setLoading(false);
    }
  };

  const uploadedCount = REQUIRED_KYC_DOCS.filter((d) => Boolean(uploadedDocs[d.type])).length;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {!currentUser ? (
          <>
            <Animated.View
              style={[
                styles.brandHeader,
                { opacity: fadeAnim, transform: [{ translateY: slideAnim }] },
              ]}
            >
              <View style={styles.logoBadge}>
                <ShieldCheck size={28} color="#FFFFFF" />
              </View>
              <Text style={styles.brandTitle}>Ekride Captain</Text>
              <Text style={styles.brandSubtitle}>
                Earn across Bike, Auto, Cab, Parcel & Mini-Truck trips
              </Text>
            </Animated.View>

            <Animated.View
              style={[
                styles.card,
                { opacity: fadeAnim, transform: [{ translateY: slideAnim }] },
              ]}
            >
              <Text style={styles.cardTitle}>
                {authStep === 'phone' ? 'Captain Sign Up / Sign In' : 'Verify Captain OTP'}
              </Text>
              <Text style={styles.cardDescription}>
                {authStep === 'phone'
                  ? 'Continue with Google or receive an instant OTP on WhatsApp / Phone.'
                  : `Enter the OTP sent via ${channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} to ${countryCode} ${phone}`}
              </Text>

              {authStep === 'phone' ? (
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
                      <Smartphone size={15} color={channel === 'sms' ? '#FFFFFF' : '#059669'} />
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

              {authStep === 'phone' ? (
                <>
                  <Text style={styles.inputLabel}>Captain Full Name (for signup)</Text>
                  <View style={styles.nameInputWrap}>
                    <User size={17} color="#64748B" />
                    <TextInput
                      style={styles.phoneInput}
                      value={fullName}
                      onChangeText={setFullName}
                      placeholder="Your Full Name (optional)"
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
                        placeholder="9876543211"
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
                  <Text style={styles.inputLabel}>Verification Code</Text>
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
                        setAuthStep('phone');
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
                      <RefreshCw size={14} color={resendSeconds > 0 ? '#94A3B8' : '#059669'} />
                      <Text style={[styles.linkText, resendSeconds > 0 && styles.disabledLink]}>
                        {resendSeconds > 0 ? `Resend in ${resendSeconds}s` : 'Resend OTP'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </Animated.View>
          </>
        ) : (
          <>
            {/* Authenticated Captain KYC Verification Form */}
            <View style={styles.kycHeaderCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.kycHeaderTitle}>Captain KYC Verification</Text>
                <Text style={styles.kycHeaderSub}>
                  Required docs uploaded this session: {uploadedCount} / {REQUIRED_KYC_DOCS.length}
                </Text>
              </View>
              <TouchableOpacity style={styles.dashboardPill} onPress={onProceedToDashboard}>
                <Text style={styles.dashboardPillText}>Go to Duty →</Text>
              </TouchableOpacity>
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

            {/* Primary 4 Required Document Checklist */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Required KYC Documents</Text>
              <View style={styles.checklistGrid}>
                {REQUIRED_KYC_DOCS.map((item) => {
                  const uploaded = uploadedDocs[item.type];
                  const selected = selectedDocType === item.type;
                  return (
                    <TouchableOpacity
                      key={item.type}
                      style={[
                        styles.docCheckTile,
                        selected && styles.docCheckTileSelected,
                        uploaded && styles.docCheckTileUploaded,
                      ]}
                      onPress={() => handleSelectDocType(item.type)}
                    >
                      <View style={styles.docTileTop}>
                        {uploaded ? (
                          <CheckCircle2 size={18} color="#059669" />
                        ) : (
                          <FileCheck size={18} color={selected ? '#059669' : '#64748B'} />
                        )}
                        <Text style={styles.docStatusTag}>
                          {uploaded ? uploaded.status.toUpperCase() : 'REQUIRED'}
                        </Text>
                      </View>
                      <Text style={styles.docTileTitle}>{item.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.inputLabel}>All Supported Document Types</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {KYC_DOC_TYPES.map((dt) => (
                  <TouchableOpacity
                    key={dt}
                    style={[styles.smallChip, selectedDocType === dt && styles.smallChipActive]}
                    onPress={() => handleSelectDocType(dt)}
                  >
                    <Text
                      style={[
                        styles.smallChipText,
                        selectedDocType === dt && styles.smallChipTextActive,
                      ]}
                    >
                      {dt.replace(/_/g, ' ')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <Text style={styles.inputLabel}>Document Number (optional for selfie)</Text>
              <TextInput
                style={styles.input}
                value={docNumber}
                onChangeText={setDocNumber}
                placeholder="e.g., KA01-20230012345"
              />

              <Text style={styles.inputLabel}>File Storage Key / Capture Reference</Text>
              <TextInput
                style={styles.input}
                value={fileKey}
                onChangeText={setFileKey}
                placeholder="kyc/captain/driving_license.jpg"
              />

              <Text style={styles.inputLabel}>MIME Type</Text>
              <View style={styles.mimeRow}>
                {MIME_TYPES.map((mt) => (
                  <TouchableOpacity
                    key={mt}
                    style={[styles.smallChip, mimeType === mt && styles.smallChipActive]}
                    onPress={() => setMimeType(mt)}
                  >
                    <Text
                      style={[styles.smallChipText, mimeType === mt && styles.smallChipTextActive]}
                    >
                      {mt.split('/')[1].toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.inputLabel}>Expiry Date YYYY-MM-DD (optional)</Text>
              <TextInput
                style={styles.input}
                value={expiresAt}
                onChangeText={setExpiresAt}
                placeholder="2030-12-31"
              />

              <TouchableOpacity
                style={[styles.primaryButton, { marginTop: 14 }, loading && styles.disabledButton]}
                onPress={handleUploadKyc}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <UploadCloud size={18} color="#FFFFFF" />
                    <Text style={styles.primaryButtonText}>
                      Upload {selectedDocType.replace(/_/g, ' ')}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            <TouchableOpacity style={styles.continueBtn} onPress={onProceedToDashboard}>
              <Text style={styles.continueBtnText}>Open Earnings & Duty Dashboard</Text>
              <ArrowRight size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </>
        )}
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
    padding: 18,
    justifyContent: 'center',
  },
  brandHeader: {
    alignItems: 'center',
    marginBottom: 24,
  },
  logoBadge: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  brandTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: '#0F172A',
  },
  brandSubtitle: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  cardDescription: {
    fontSize: 13,
    color: '#64748B',
    marginBottom: 16,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 10,
    marginBottom: 6,
  },
  phoneRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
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
    marginBottom: 16,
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
    backgroundColor: '#059669',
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
    marginTop: 14,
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
    color: '#059669',
  },
  disabledLink: {
    color: '#94A3B8',
  },
  kycHeaderCard: {
    backgroundColor: '#064E3B',
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
    gap: 10,
  },
  kycHeaderTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  kycHeaderSub: {
    color: '#A7F3D0',
    fontSize: 12,
    marginTop: 2,
  },
  dashboardPill: {
    backgroundColor: '#10B981',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  dashboardPillText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 12,
  },
  checklistGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  docCheckTile: {
    width: '48%',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 10,
  },
  docCheckTileSelected: {
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
  },
  docCheckTileUploaded: {
    borderColor: '#10B981',
  },
  docTileTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  docStatusTag: {
    fontSize: 9,
    fontWeight: '800',
    color: '#475569',
  },
  docTileTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  chipRow: {
    gap: 8,
    paddingVertical: 4,
  },
  mimeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  smallChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  smallChipActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  smallChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
    textTransform: 'capitalize',
  },
  smallChipTextActive: {
    color: '#FFFFFF',
  },
  input: {
    height: 44,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    backgroundColor: '#F8FAFC',
    fontSize: 14,
    color: '#0F172A',
  },
  continueBtn: {
    height: 50,
    borderRadius: 12,
    backgroundColor: '#0F172A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  continueBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  errorBanner: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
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
    marginBottom: 12,
  },
  infoText: {
    color: '#065F46',
    fontSize: 13,
    fontWeight: '600',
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
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  channelPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  channelPillTextActive: {
    color: '#FFFFFF',
  },
  nameInputWrap: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  whatsappButton: {
    backgroundColor: '#16A34A',
  },
  waOpenBtn: {
    marginTop: 8,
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
});
