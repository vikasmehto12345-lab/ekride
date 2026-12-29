import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import {
  ArrowDownToLine,
  Check,
  MapPin,
  Navigation,
  Power,
  RefreshCw,
  Star,
  Wallet,
  X,
} from 'lucide-react-native';
import {
  withdrawWalletSchema,
  type BookingRecord,
  type DispatchOfferEvent,
  type WalletRecord,
} from '@ekride/shared';
import {
  acceptBooking,
  ApiClientError,
  fetchIncomingRequests,
  getActiveStickerAds,
  getCaptainEarnings,
  getWalletBalance,
  rejectBooking,
  toggleOnline,
  withdrawWallet,
  type CaptainEarningsSummary,
  type StickerAdItem,
} from '../services/api';
import { EkrideMap } from '../components/EkrideMap';

const IS_DEV =
  typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';

interface EarningsRequestsScreenProps {
  onAcceptedTrip: (booking: BookingRecord) => void;
  onOpenKyc: () => void;
}

export function EarningsRequestsScreen({
  onAcceptedTrip,
  onOpenKyc,
}: EarningsRequestsScreenProps) {
  const [earnings, setEarnings] = useState<CaptainEarningsSummary | null>(null);
  const [wallet, setWallet] = useState<WalletRecord | null>(null);
  const [stickerAds, setStickerAds] = useState<StickerAdItem[]>([]);
  const [isOnline, setIsOnline] = useState(false);
  const [city, setCity] = useState('Bengaluru');
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: 12.9716,
    lng: 77.5946,
  });
  const [offers, setOffers] = useState<DispatchOfferEvent[]>([]);
  const [manualBookingId, setManualBookingId] = useState('');
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Withdraw Modal state
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('500');
  const [payoutMethod, setPayoutMethod] = useState<'upi' | 'bank_transfer'>('upi');
  const [upiId, setUpiId] = useState('');
  const [accountHolderName, setAccountHolderName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifscCode, setIfscCode] = useState('');
  const [bankName, setBankName] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);

  const captureCurrentCoords = useCallback(async (): Promise<{ lat: number; lng: number }> => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCoords(next);
        return next;
      }
    } catch {
      // Fallback to last known coords
    }
    return coords;
  }, [coords]);

  const loadDashboard = useCallback(async () => {
    setError(null);
    try {
      const [earningsRes, walletRes, adsRes] = await Promise.all([
        getCaptainEarnings(),
        getWalletBalance().catch(() => null),
        getActiveStickerAds(earnings?.captainProfile?.city).catch(() => []),
      ]);
      setEarnings(earningsRes);
      setStickerAds(adsRes);
      setIsOnline(earningsRes.isOnline);
      if (earningsRes.captainProfile?.city) {
        setCity(earningsRes.captainProfile.city);
      }
      if (walletRes) {
        setWallet(walletRes.wallet);
      } else if (earningsRes.wallet) {
        setWallet(earningsRes.wallet);
      }
      if (earningsRes.activeBooking) {
        onAcceptedTrip(earningsRes.activeBooking);
      }

      if (earningsRes.pendingOffers.length > 0) {
        setOffers(earningsRes.pendingOffers);
      } else if (earningsRes.isOnline) {
        const polled = await fetchIncomingRequests();
        setOffers(polled);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load captain dashboard');
    } finally {
      setLoading(false);
    }
  }, [onAcceptedTrip]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Poll incoming requests every 5s when captain is Online
  useEffect(() => {
    if (!isOnline) return;
    const timer = setInterval(async () => {
      try {
        const [earningsRes, polled] = await Promise.all([
          getCaptainEarnings().catch(() => null),
          fetchIncomingRequests(),
        ]);
        if (earningsRes?.pendingOffers && earningsRes.pendingOffers.length > 0) {
          setOffers(earningsRes.pendingOffers);
        } else if (polled.length > 0) {
          setOffers(polled);
        }
      } catch {
        // Silent background poll
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [isOnline]);

  const handleToggleOnline = async (nextOnline: boolean) => {
    setToggling(true);
    setError(null);
    setInfoMessage(null);
    try {
      const current = await captureCurrentCoords();
      const res = await toggleOnline({
        isOnline: nextOnline,
        lat: current.lat,
        lng: current.lng,
        city: city.trim() || 'Bengaluru',
      });
      setIsOnline(res.isOnline);
      if (res.pendingOffers.length > 0) {
        setOffers(res.pendingOffers);
      } else if (res.isOnline) {
        const polled = await fetchIncomingRequests();
        setOffers(polled);
      } else {
        setOffers([]);
      }
      setInfoMessage(res.isOnline ? 'You are now ONLINE and receiving requests' : 'You are OFFLINE');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to toggle duty status');
    } finally {
      setToggling(false);
    }
  };

  const handleAcceptOffer = async (bookingId: string) => {
    setProcessingId(bookingId);
    setError(null);
    try {
      const current = await captureCurrentCoords();
      const booking = await acceptBooking({
        bookingId,
        action: 'accept',
        currentLat: current.lat,
        currentLng: current.lng,
      });
      setOffers((prev) => prev.filter((o) => o.bookingId !== bookingId));
      onAcceptedTrip(booking);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to accept request');
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectOffer = async (bookingId: string) => {
    setProcessingId(bookingId);
    setError(null);
    try {
      await rejectBooking({
        bookingId,
        action: 'reject',
        rejectionReason: 'Captain unavailable',
      });
      setOffers((prev) => prev.filter((o) => o.bookingId !== bookingId));
      setInfoMessage('Request declined');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to decline request');
    } finally {
      setProcessingId(null);
    }
  };

  const handleWithdrawSubmit = async () => {
    setError(null);
    const parsed = withdrawWalletSchema.safeParse({
      amount: Number(withdrawAmount),
      payoutMethod,
      upiId: payoutMethod === 'upi' ? upiId.trim() : undefined,
      bankAccount:
        payoutMethod === 'bank_transfer'
          ? {
              accountHolderName: accountHolderName.trim(),
              accountNumber: accountNumber.trim(),
              ifscCode: ifscCode.trim().toUpperCase(),
              bankName: bankName.trim() || undefined,
            }
          : undefined,
    });

    if (!parsed.success) {
      setError(parsed.error.errors[0]?.message ?? 'Enter valid withdrawal details');
      return;
    }

    setWithdrawing(true);
    try {
      const res = await withdrawWallet(parsed.data);
      if (res.wallet) setWallet(res.wallet);
      setWithdrawOpen(false);
      setInfoMessage(res.message || 'Withdrawal request submitted successfully');
      void loadDashboard();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Withdrawal failed');
    } finally {
      setWithdrawing(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#059669" />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      {/* Online / Offline Duty Banner */}
      <View style={[styles.dutyCard, isOnline ? styles.dutyCardOnline : styles.dutyCardOffline]}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Power size={18} color="#FFFFFF" />
            <Text style={styles.dutyTitle}>{isOnline ? 'ON DUTY (ONLINE)' : 'OFF DUTY (OFFLINE)'}</Text>
          </View>
          <Text style={styles.dutySub}>
            GPS: {coords.lat.toFixed(4)}, {coords.lng.toFixed(4)} • {city}
          </Text>
          {earnings?.kycStatus && earnings.kycStatus !== 'approved' ? (
            <TouchableOpacity onPress={onOpenKyc}>
              <Text style={styles.kycWarnLink}>
                KYC: {earnings.kycStatus.toUpperCase()} — Tap to review/upload docs →
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
        {toggling ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Switch
            value={isOnline}
            onValueChange={(val) => void handleToggleOnline(val)}
            trackColor={{ false: '#475569', true: '#34D399' }}
            thumbColor="#FFFFFF"
          />
        )}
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

      {/* Captain Sticker Ads Promo Strip */}
      {stickerAds.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 10, paddingVertical: 4, marginBottom: 10 }}
        >
          {stickerAds.map((ad) => (
            <TouchableOpacity
              key={ad.id}
              activeOpacity={0.85}
              onPress={() => {
                if (ad.ctaUrl) {
                  void Linking.openURL(ad.ctaUrl);
                } else {
                  setInfoMessage(`${ad.badgeText}: ${ad.title}`);
                }
              }}
              style={{
                width: 265,
                borderRadius: 16,
                padding: 13,
                backgroundColor: ad.bgColor || '#7C2D12',
              }}
            >
              <Text
                style={{
                  alignSelf: 'flex-start',
                  fontSize: 10,
                  fontWeight: '800',
                  color: ad.textColor || '#FFFFFF',
                  backgroundColor: 'rgba(255,255,255,0.2)',
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  borderRadius: 999,
                }}
              >
                {ad.badgeText}
              </Text>
              <Text
                numberOfLines={1}
                style={{ fontSize: 14, fontWeight: '800', color: ad.textColor || '#FFFFFF', marginTop: 6 }}
              >
                {ad.title}
              </Text>
              {ad.subtitle ? (
                <Text
                  numberOfLines={2}
                  style={{ fontSize: 11, color: ad.textColor || '#FFFFFF', opacity: 0.9, marginTop: 3 }}
                >
                  {ad.subtitle}
                </Text>
              ) : null}
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}

      {/* Live Captain Duty Radar Map */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Live Duty Map</Text>
          <Text style={styles.refreshText}>
            {isOnline ? '● Scanning Nearby' : 'Offline'}
          </Text>
        </View>
        <EkrideMap
          captain={{ lat: coords.lat, lng: coords.lng, label: 'You' }}
          pickup={
            offers[0]
              ? { lat: offers[0].pickup.lat, lng: offers[0].pickup.lng, label: 'Pickup' }
              : null
          }
          drop={
            offers[0]
              ? { lat: offers[0].drop.lat, lng: offers[0].drop.lng, label: 'Drop' }
              : null
          }
          height={200}
        />
      </View>

      {/* Earnings Summary Card */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Earnings Summary</Text>
          <TouchableOpacity style={styles.refreshBtn} onPress={() => void loadDashboard()}>
            <RefreshCw size={14} color="#059669" />
            <Text style={styles.refreshText}>Refresh</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.statsGrid}>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Today</Text>
            <Text style={styles.statValue}>
              {earnings?.currency ?? 'INR'} {(earnings?.todayEarnings ?? 0).toFixed(0)}
            </Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>This Week</Text>
            <Text style={styles.statValue}>
              {earnings?.currency ?? 'INR'} {(earnings?.weeklyEarnings ?? 0).toFixed(0)}
            </Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Trips</Text>
            <Text style={styles.statValue}>{earnings?.completedTrips ?? 0}</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Rating</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Star size={15} color="#F59E0B" fill="#F59E0B" />
              <Text style={styles.statValue}>{(earnings?.ratingAvg ?? 5).toFixed(1)}</Text>
            </View>
          </View>
        </View>

        <View
          style={{
            marginTop: 12,
            padding: 12,
            borderRadius: 12,
            backgroundColor: earnings?.cashLimitBlocked ? '#FEF2F2' : '#F8FAFC',
            borderWidth: 1,
            borderColor: earnings?.cashLimitBlocked ? '#FECACA' : '#E2E8F0',
          }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#0F172A' }}>
              Cash in Hand (Daily Cap)
            </Text>
            <Text
              style={{
                fontSize: 13,
                fontWeight: '800',
                color: earnings?.cashLimitBlocked ? '#DC2626' : '#059669',
              }}
            >
              INR {(earnings?.cashInHand ?? 0).toFixed(0)} / {earnings?.cashLimit ?? 1000}
            </Text>
          </View>
          <View
            style={{
              height: 7,
              backgroundColor: '#E2E8F0',
              borderRadius: 999,
              marginTop: 8,
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                height: '100%',
                width: `${Math.min(
                  100,
                  Math.round(((earnings?.cashInHand ?? 0) / (earnings?.cashLimit ?? 1000)) * 100)
                )}%`,
                backgroundColor: earnings?.cashLimitBlocked ? '#DC2626' : '#10B981',
              }}
            />
          </View>
          <Text style={{ fontSize: 11, color: earnings?.cashLimitBlocked ? '#B91C1C' : '#64748B', marginTop: 6 }}>
            {earnings?.cashLimitBlocked
              ? 'ID locked: ₹1,000 cash limit reached. Deposit cash with Ekride Admin to unlock.'
              : 'Online payments auto-settle to your wallet after commission.'}
          </Text>
        </View>
      </View>

      {/* Wallet Balance & Withdraw */}
      <View style={styles.walletCard}>
        <View style={styles.walletRow}>
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Wallet size={16} color="#34D399" />
              <Text style={styles.walletLabel}>Captain Wallet Balance</Text>
            </View>
            <Text style={styles.walletAmount}>
              {wallet?.currency ?? 'INR'} {(wallet?.balance ?? 0).toFixed(2)}
            </Text>
            <Text style={styles.walletLocked}>
              Locked: {wallet?.currency ?? 'INR'} {(wallet?.lockedBalance ?? 0).toFixed(2)}
            </Text>
          </View>
          <TouchableOpacity style={styles.withdrawBtn} onPress={() => setWithdrawOpen(true)}>
            <ArrowDownToLine size={16} color="#0F172A" />
            <Text style={styles.withdrawBtnText}>Withdraw</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Incoming Ride / Parcel / Truck Requests */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Incoming Dispatch Requests</Text>
          <Text style={styles.countBadge}>{offers.length}</Text>
        </View>

        {!isOnline ? (
          <Text style={styles.mutedText}>
            Go ONLINE above to start receiving nearby Ride, Parcel, and Mini-Truck dispatch offers.
          </Text>
        ) : offers.length === 0 ? (
          <View style={styles.emptyOffersBox}>
            <Navigation size={26} color="#94A3B8" />
            <Text style={styles.mutedText}>
              Scanning nearby requests in {city}... Pull or tap Refresh anytime.
            </Text>
          </View>
        ) : (
          <View style={styles.offerList}>
            {offers.map((offer) => {
              const busy = processingId === offer.bookingId;
              return (
                <View key={offer.bookingId} style={styles.offerCard}>
                  <View style={styles.offerHeader}>
                    <View style={styles.serviceBadge}>
                      <Text style={styles.serviceBadgeText}>
                        {offer.serviceType.toUpperCase()} • {offer.vehicleType.replace(/_/g, ' ')}
                      </Text>
                    </View>
                    <Text style={styles.offerFare}>
                      {offer.currency} {offer.estimatedFare.toFixed(0)}
                    </Text>
                  </View>

                  <Text style={styles.offerMeta}>
                    #{offer.bookingCode} • {offer.estimatedDistanceKm.toFixed(1)} km trip
                  </Text>

                  <View style={styles.offerRoute}>
                    <View style={styles.routeItem}>
                      <MapPin size={14} color="#059669" />
                      <Text style={styles.routeText} numberOfLines={2}>
                        Pickup: {offer.pickup.address}
                      </Text>
                    </View>
                    <View style={styles.routeItem}>
                      <MapPin size={14} color="#DC2626" />
                      <Text style={styles.routeText} numberOfLines={2}>
                        Drop: {offer.drop.address}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.offerActions}>
                    <TouchableOpacity
                      style={styles.rejectBtn}
                      onPress={() => void handleRejectOffer(offer.bookingId)}
                      disabled={busy}
                    >
                      <X size={16} color="#DC2626" />
                      <Text style={styles.rejectBtnText}>Reject</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.acceptBtn}
                      onPress={() => void handleAcceptOffer(offer.bookingId)}
                      disabled={busy}
                    >
                      {busy ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <>
                          <Check size={16} color="#FFFFFF" />
                          <Text style={styles.acceptBtnText}>Accept Trip</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* Quick Direct Accept by Booking UUID for local dev testing only */}
        {IS_DEV ? (
          <View style={styles.manualAcceptWrap}>
            <Text style={styles.fieldLabel}>Direct Accept by Booking ID (Dev Only)</Text>
            <View style={styles.manualRow}>
              <TextInput
                style={styles.manualInput}
                value={manualBookingId}
                onChangeText={setManualBookingId}
                placeholder="Paste booking UUID..."
              />
              <TouchableOpacity
                style={styles.manualBtn}
                onPress={() => {
                  if (manualBookingId.trim()) {
                    void handleAcceptOffer(manualBookingId.trim());
                  }
                }}
              >
                <Text style={styles.manualBtnText}>Accept</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
      </View>

      {/* Withdraw Modal */}
      <Modal
        visible={withdrawOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setWithdrawOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.modalTitle}>Withdraw Earnings</Text>
              <TouchableOpacity onPress={() => setWithdrawOpen(false)}>
                <X size={20} color="#475569" />
              </TouchableOpacity>
            </View>

            <Text style={styles.fieldLabel}>Amount ({wallet?.currency ?? 'INR'})</Text>
            <TextInput
              style={styles.input}
              value={withdrawAmount}
              onChangeText={setWithdrawAmount}
              keyboardType="numeric"
              placeholder="500"
            />

            <Text style={styles.fieldLabel}>Payout Method</Text>
            <View style={styles.payoutToggle}>
              <TouchableOpacity
                style={[styles.payoutPill, payoutMethod === 'upi' && styles.payoutPillActive]}
                onPress={() => setPayoutMethod('upi')}
              >
                <Text
                  style={[
                    styles.payoutPillText,
                    payoutMethod === 'upi' && styles.payoutPillTextActive,
                  ]}
                >
                  UPI Transfer
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.payoutPill,
                  payoutMethod === 'bank_transfer' && styles.payoutPillActive,
                ]}
                onPress={() => setPayoutMethod('bank_transfer')}
              >
                <Text
                  style={[
                    styles.payoutPillText,
                    payoutMethod === 'bank_transfer' && styles.payoutPillTextActive,
                  ]}
                >
                  Bank Account
                </Text>
              </TouchableOpacity>
            </View>

            {payoutMethod === 'upi' ? (
              <>
                <Text style={styles.fieldLabel}>UPI ID</Text>
                <TextInput
                  style={styles.input}
                  value={upiId}
                  onChangeText={setUpiId}
                  placeholder="captain@oksbi"
                  autoCapitalize="none"
                />
              </>
            ) : (
              <View style={{ gap: 8 }}>
                <TextInput
                  style={styles.input}
                  value={accountHolderName}
                  onChangeText={setAccountHolderName}
                  placeholder="Account Holder Name"
                />
                <TextInput
                  style={styles.input}
                  value={accountNumber}
                  onChangeText={setAccountNumber}
                  placeholder="Account Number"
                  keyboardType="number-pad"
                />
                <TextInput
                  style={styles.input}
                  value={ifscCode}
                  onChangeText={(t) => setIfscCode(t.toUpperCase())}
                  placeholder="IFSC Code (e.g., HDFC0001234)"
                  autoCapitalize="characters"
                />
                <TextInput
                  style={styles.input}
                  value={bankName}
                  onChangeText={setBankName}
                  placeholder="Bank Name (optional)"
                />
              </View>
            )}

            <TouchableOpacity
              style={[styles.primaryButton, { marginTop: 16 }]}
              onPress={handleWithdrawSubmit}
              disabled={withdrawing}
            >
              {withdrawing ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryButtonText}>Confirm Withdrawal</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
  },
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  dutyCard: {
    borderRadius: 18,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  dutyCardOnline: {
    backgroundColor: '#059669',
  },
  dutyCardOffline: {
    backgroundColor: '#334155',
  },
  dutyTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  dutySub: {
    color: '#E2E8F0',
    fontSize: 12,
    marginTop: 4,
  },
  kycWarnLink: {
    color: '#FDE68A',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 6,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  refreshText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#059669',
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statBox: {
    width: '48%',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  statValue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 3,
  },
  walletCard: {
    backgroundColor: '#0F172A',
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
  },
  walletRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  walletLabel: {
    color: '#E2E8F0',
    fontSize: 13,
    fontWeight: '600',
  },
  walletAmount: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '800',
    marginTop: 4,
  },
  walletLocked: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 2,
  },
  withdrawBtn: {
    backgroundColor: '#34D399',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  withdrawBtnText: {
    color: '#0F172A',
    fontWeight: '800',
    fontSize: 13,
  },
  countBadge: {
    backgroundColor: '#ECFDF5',
    color: '#059669',
    fontWeight: '800',
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  emptyOffersBox: {
    alignItems: 'center',
    paddingVertical: 18,
    gap: 8,
  },
  offerList: {
    gap: 12,
  },
  offerCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  offerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  serviceBadge: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  serviceBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  offerFare: {
    fontSize: 18,
    fontWeight: '800',
    color: '#059669',
  },
  offerMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginTop: 6,
  },
  offerRoute: {
    marginTop: 8,
    gap: 6,
  },
  routeItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  routeText: {
    fontSize: 12,
    color: '#1E293B',
    flex: 1,
  },
  offerActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  rejectBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  rejectBtnText: {
    color: '#DC2626',
    fontWeight: '700',
    fontSize: 13,
  },
  acceptBtn: {
    flex: 2,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#059669',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  acceptBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
  },
  manualAcceptWrap: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  manualRow: {
    flexDirection: 'row',
    gap: 8,
  },
  manualInput: {
    flex: 1,
    height: 40,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    fontSize: 12,
    backgroundColor: '#F8FAFC',
  },
  manualBtn: {
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 8,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  manualBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginTop: 8,
    marginBottom: 6,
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
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    paddingBottom: 30,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  payoutToggle: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  payoutPill: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  payoutPillActive: {
    backgroundColor: '#059669',
  },
  payoutPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  payoutPillTextActive: {
    color: '#FFFFFF',
  },
  primaryButton: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  mutedText: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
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
    padding: 10,
    marginBottom: 12,
  },
  infoText: {
    color: '#065F46',
    fontSize: 12,
    fontWeight: '600',
  },
});
