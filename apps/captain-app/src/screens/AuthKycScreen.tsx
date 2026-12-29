import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as WebBrowser from 'expo-web-browser';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  FileCheck,
  ImagePlus,
  Send,
  ShieldCheck,
  Smartphone,
  UploadCloud,
  User,
} from 'lucide-react-native';
import {
  KYC_DOC_TYPES,
  kycUploadSchema,
  type AuthSessionResponse,
  type AuthUser,
  type CaptainKycDocument,
  type KycDocType,
  type KycStatus,
} from '@ekride/shared';
import {
  ApiClientError,
  firebaseLogin,
  getCaptainKycStatus,
  getGoogleMobileAuthUrl,
  submitAllKycDocuments,
  uploadKycDocument,
} from '../services/api';

WebBrowser.maybeCompleteAuthSession();

interface AuthKycScreenProps {
  currentUser: AuthUser | null;
  onAuthenticated: (session: AuthSessionResponse) => void;
  onProceedToDashboard: () => void;
}

const REQUIRED_KYC_DOCS: { type: KycDocType; label: string; sampleNumber: string }[] = [
  { type: 'driving_license', label: 'Driving License', sampleNumber: 'BR01-20230012345' },
  { type: 'vehicle_rc', label: 'Vehicle RC', sampleNumber: 'BR09AB1234' },
  { type: 'aadhaar_or_id', label: 'Aadhaar / Gov ID', sampleNumber: '4589-1204-7788' },
  { type: 'profile_selfie', label: 'Profile Selfie', sampleNumber: '' },
];

export function AuthKycScreen({
  currentUser,
  onAuthenticated,
  onProceedToDashboard,
}: AuthKycScreenProps) {
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(20)).current;

  // KYC Upload state
  const [selectedDocType, setSelectedDocType] = useState<KycDocType>('driving_license');
  const [docNumber, setDocNumber] = useState('');
  const [mimeType, setMimeType] =
    useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [pickedUri, setPickedUri] = useState<string | null>(null);
  const [pickedBase64, setPickedBase64] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState('');
  const [uploadedDocs, setUploadedDocs] = useState<Record<string, CaptainKycDocument>>({});
  const [kycStatus, setKycStatus] = useState<KycStatus>('pending');
  const [kycRejectionReason, setKycRejectionReason] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [submittingAll, setSubmittingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }),
      Animated.spring(slideAnim, { toValue: 0, friction: 7, useNativeDriver: true }),
    ]).start();
  }, [fadeAnim, slideAnim]);

  const loadExistingKyc = useCallback(async () => {
    if (!currentUser) return;
    try {
      const overview = await getCaptainKycStatus();
      setKycStatus(overview.kycStatus);
      setKycRejectionReason(overview.kycRejectionReason);
      const map: Record<string, CaptainKycDocument> = {};
      for (const doc of overview.docs) {
        map[doc.docType] = doc;
      }
      setUploadedDocs(map);
    } catch {
      // ignore initial KYC fetch errors if fresh signup
    }
  }, [currentUser]);

  useEffect(() => {
    void loadExistingKyc();
  }, [loadExistingKyc]);

  const launchFirebaseAuth = async (mode: 'choose' | 'phone') => {
    setError(null);
    setInfoMessage(null);

    let fullPhoneParam: string | undefined;
    if (mode === 'phone') {
      const cleaned = phone.replace(/[^0-9]/g, '');
      if (cleaned.length > 0 && cleaned.length < 7) {
        setError('Enter a valid 10-digit mobile number or leave blank to type inside Firebase screen.');
        return;
      }
      if (cleaned.length >= 7) {
        const prefix = countryCode.trim().startsWith('+') ? countryCode.trim() : `+${countryCode.trim()}`;
        fullPhoneParam = `${prefix}${cleaned}`;
      }
      setPhoneLoading(true);
    } else {
      setGoogleLoading(true);
    }

    try {
      const redirectUri = 'ekride-captain://auth';
      const authUrl = getGoogleMobileAuthUrl(redirectUri, mode, fullPhoneParam);
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
      if (result.type === 'success' && result.url) {
        const queryPart = result.url.split('?')[1] ?? '';
        const params = new URLSearchParams(queryPart);
        const idToken = params.get('idToken');
        if (!idToken) {
          throw new Error('Firebase Sign-In did not return a token.');
        }
        const session = await firebaseLogin(idToken, fullName.trim() || undefined);
        setInfoMessage('Signed in as Captain! Upload all 4 KYC documents below for Admin review.');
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

  const handleSelectDocType = (docType: KycDocType) => {
    setSelectedDocType(docType);
    const meta = REQUIRED_KYC_DOCS.find((d) => d.type === docType);
    setDocNumber(uploadedDocs[docType]?.docNumber || meta?.sampleNumber || '');
    setPickedUri(null);
    setPickedBase64(null);
    setError(null);
  };

  const handlePickDocument = async (source: 'camera' | 'gallery') => {
    setError(null);
    try {
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          setError('Camera permission is required to photograph KYC documents.');
          return;
        }
        const res = await ImagePicker.launchCameraAsync({
          mediaTypes: ['images'],
          quality: 0.55,
          base64: true,
        });
        if (!res.canceled && res.assets[0]) {
          const asset = res.assets[0];
          setPickedUri(asset.uri);
          setPickedBase64(asset.base64 ?? null);
          setMimeType(asset.mimeType === 'image/png' ? 'image/png' : 'image/jpeg');
        }
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          setError('Gallery permission is required to select KYC document photos.');
          return;
        }
        const res = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          quality: 0.55,
          base64: true,
        });
        if (!res.canceled && res.assets[0]) {
          const asset = res.assets[0];
          setPickedUri(asset.uri);
          setPickedBase64(asset.base64 ?? null);
          setMimeType(
            asset.mimeType === 'image/png'
              ? 'image/png'
              : asset.mimeType === 'image/webp'
                ? 'image/webp'
                : 'image/jpeg'
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to pick document photo');
    }
  };

  const handleUploadKyc = async () => {
    setError(null);
    setInfoMessage(null);

    if (!pickedBase64) {
      setError('Please select or capture a clear photo of this document before uploading.');
      return;
    }

    const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    const parsed = kycUploadSchema.safeParse({
      docType: selectedDocType,
      docNumber: docNumber.trim() || undefined,
      fileKey: `kyc/captain/${selectedDocType}_${Date.now()}.${ext}`,
      mimeType,
      expiresAt: expiresAt.trim() || undefined,
      contentBase64: pickedBase64,
    });

    if (!parsed.success) {
      setError(parsed.error.errors[0]?.message ?? 'Please fill valid KYC document details');
      return;
    }

    setLoading(true);
    try {
      const doc = await uploadKycDocument(parsed.data);
      setUploadedDocs((prev) => ({ ...prev, [doc.docType]: doc }));
      setPickedUri(null);
      setPickedBase64(null);
      setInfoMessage(
        `${selectedDocType.replace(/_/g, ' ')} uploaded! Once all 4 required docs are uploaded, tap Submit Registration.`
      );
      await loadExistingKyc();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'KYC upload failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitAllToAdmin = async () => {
    setError(null);
    setInfoMessage(null);
    setSubmittingAll(true);
    try {
      const res = await submitAllKycDocuments();
      setKycStatus(res.captain.kycStatus);
      setInfoMessage(
        'All 4 KYC documents submitted! Ekride Admin will review your photos and approve or reject shortly.'
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Upload all 4 required documents before submitting'
      );
    } finally {
      setSubmittingAll(false);
    }
  };

  const uploadedCount = REQUIRED_KYC_DOCS.filter((d) => Boolean(uploadedDocs[d.type])).length;
  const allRequiredUploaded = uploadedCount === REQUIRED_KYC_DOCS.length;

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
              <Text style={styles.cardTitle}>Captain Sign Up / Sign In</Text>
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
          </>
        ) : (
          <>
            {/* Authenticated Captain KYC Verification Form */}
            <View style={styles.kycHeaderCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.kycHeaderTitle}>Captain KYC Registration</Text>
                <Text style={styles.kycHeaderSub}>
                  Docs uploaded: {uploadedCount} / {REQUIRED_KYC_DOCS.length} • Status:{' '}
                  {kycStatus.replace('_', ' ').toUpperCase()}
                </Text>
              </View>
              <TouchableOpacity style={styles.dashboardPill} onPress={onProceedToDashboard}>
                <Text style={styles.dashboardPillText}>
                  {kycStatus === 'approved' ? 'Go to Duty →' : 'Dashboard →'}
                </Text>
              </TouchableOpacity>
            </View>

            {kycStatus === 'rejected' && kycRejectionReason ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>
                  Rejected by Admin: {kycRejectionReason}. Please re-upload clear photos and submit again.
                </Text>
              </View>
            ) : null}

            {kycStatus === 'under_review' ? (
              <View style={styles.infoBanner}>
                <Text style={styles.infoText}>
                  Your KYC documents are submitted and waiting for Ekride Admin approval.
                </Text>
              </View>
            ) : null}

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
              <Text style={styles.cardTitle}>Step 1: Upload All 4 Required Documents</Text>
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

              <Text style={styles.inputLabel}>Additional Supported Documents</Text>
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
                placeholder="e.g., BR01-20230012345"
              />

              <Text style={styles.inputLabel}>Upload Photo (Camera or Gallery)</Text>
              <View style={styles.pickerRow}>
                <TouchableOpacity
                  style={styles.pickerBtn}
                  onPress={() => void handlePickDocument('camera')}
                >
                  <Camera size={16} color="#065F46" />
                  <Text style={styles.pickerBtnText}>Take Photo</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.pickerBtn}
                  onPress={() => void handlePickDocument('gallery')}
                >
                  <ImagePlus size={16} color="#065F46" />
                  <Text style={styles.pickerBtnText}>Choose Gallery</Text>
                </TouchableOpacity>
              </View>

              {pickedUri ? (
                <View style={styles.previewWrap}>
                  <Image source={{ uri: pickedUri }} style={styles.previewImage} resizeMode="cover" />
                  <Text style={styles.previewCaption}>Ready to upload ({mimeType})</Text>
                </View>
              ) : null}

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

            <TouchableOpacity
              style={[
                styles.submitAllBtn,
                (!allRequiredUploaded || submittingAll) && styles.disabledButton,
              ]}
              onPress={() => void handleSubmitAllToAdmin()}
              disabled={!allRequiredUploaded || submittingAll}
            >
              {submittingAll ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Send size={17} color="#FFFFFF" />
                  <Text style={styles.continueBtnText}>
                    {allRequiredUploaded
                      ? 'Submit Registration for Admin Approval'
                      : `Upload ${REQUIRED_KYC_DOCS.length - uploadedCount} More Doc(s) to Submit`}
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.continueBtn, { marginTop: 10 }]}
              onPress={onProceedToDashboard}
            >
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
  primaryButton: {
    height: 50,
    borderRadius: 12,
    backgroundColor: '#059669',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  submitAllBtn: {
    height: 52,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  disabledButton: {
    opacity: 0.55,
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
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
  pickerRow: {
    flexDirection: 'row',
    gap: 10,
  },
  pickerBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#10B981',
    backgroundColor: '#ECFDF5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pickerBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
  },
  previewWrap: {
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
  },
  previewImage: {
    width: '100%',
    height: 160,
  },
  previewCaption: {
    padding: 6,
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
    textAlign: 'center',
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
    fontSize: 14,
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
});
