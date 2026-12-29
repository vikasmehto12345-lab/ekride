import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import {
  CheckCircle2,
  Compass,
  CreditCard,
  Gauge,
  MessageCircle,
  Navigation,
  Radio,
  RefreshCw,
  Shield,
  Star,
  UserCheck,
  XCircle,
} from 'lucide-react-native';
import {
  PAYMENT_METHODS,
  type BookingRecord,
  type BookingStatus,
  type MatchedCaptainCandidate,
  type PaymentMethod,
  type PaymentRecord,
  type TrackingEvent,
} from '@ekride/shared';
import {
  ApiClientError,
  cancelBooking,
  connectTrackingSocket,
  createPayment,
  findCaptain,
  getBooking,
  submitRating,
  verifyPayment,
} from '../services/api';
import { EkrideMap } from '../components/EkrideMap';
import { fetchRouteAndDistance } from '../services/geo';

interface LiveTrackingScreenProps {
  booking: BookingRecord | null;
  initialCandidates: MatchedCaptainCandidate[];
  onBookingUpdated: (booking: BookingRecord) => void;
  onGoHome: () => void;
}

const PROGRESS_STEPS: { key: BookingStatus; label: string }[] = [
  { key: 'searching', label: 'Searching' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'arriving', label: 'Arriving' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'completed', label: 'Completed' },
];

const RATING_TAGS = ['On Time', 'Polite', 'Safe Driving', 'Clean Vehicle', 'Careful Handling'];

const IS_DEV =
  typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';

type BookingWithCaptain = BookingRecord & {
  captain?: {
    fullName?: string | null;
    vehicleNumber?: string | null;
    vehicleType?: string;
    ratingAvg?: number;
  } | null;
};

function formatHeadingCompass(heading: number | null | undefined): string {
  if (heading === null || heading === undefined) return 'N/A';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(((heading % 360) / 45)) % 8;
  return `${Math.round(heading)}° ${dirs[idx]}`;
}

export function LiveTrackingScreen({
  booking,
  initialCandidates,
  onBookingUpdated,
  onGoHome,
}: LiveTrackingScreenProps) {
  const [tracking, setTracking] = useState<TrackingEvent | null>(null);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'disconnected' | 'error'>(
    'connecting'
  );
  const [candidates, setCandidates] = useState<MatchedCaptainCandidate[]>(initialCandidates);
  const [loadingAction, setLoadingAction] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Cancel state
  const [cancelReason, setCancelReason] = useState('Change of plans');
  const [showCancelBox, setShowCancelBox] = useState(false);

  // Payment checkout state
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    booking?.paymentMethod ?? 'upi'
  );
  const [createdPayment, setCreatedPayment] = useState<
    (PaymentRecord & {
      razorpayKeyId?: string;
      amountPaise?: number;
      upiIntentUrl?: string;
    }) | null
  >(null);
  const [showRazorpayModal, setShowRazorpayModal] = useState(false);
  const [gatewayPaymentId, setGatewayPaymentId] = useState('');
  const [gatewaySignature, setGatewaySignature] = useState(
    IS_DEV ? 'ekride_sig_verified' : ''
  );

  // Rating state
  const [ratingScore, setRatingScore] = useState(5);
  const [selectedTags, setSelectedTags] = useState<string[]>(['On Time']);
  const [ratingComment, setRatingComment] = useState('');
  const [ratingSubmitted, setRatingSubmitted] = useState(false);

  const [routeCoordinates, setRouteCoordinates] = useState<[number, number][]>([]);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.04, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  useEffect(() => {
    if (!booking) return;
    void fetchRouteAndDistance(
      { lat: booking.pickupLat, lng: booking.pickupLng },
      { lat: booking.dropLat, lng: booking.dropLng }
    ).then((r) => {
      setRouteCoordinates(r.coordinates);
    });
  }, [booking?.id, booking?.pickupLat, booking?.pickupLng, booking?.dropLat, booking?.dropLng]);

  useEffect(() => {
    setCandidates(initialCandidates);
  }, [initialCandidates]);

  useEffect(() => {
    if (booking?.paymentMethod) {
      setPaymentMethod(booking.paymentMethod);
    }
  }, [booking?.id, booking?.paymentMethod]);

  const refreshBookingState = useCallback(async () => {
    if (!booking?.id) return;
    try {
      const latest = await getBooking(booking.id);
      onBookingUpdated(latest);
    } catch {
      // Non-fatal background refresh
    }
  }, [booking?.id, onBookingUpdated]);

  const bookingRef = React.useRef<BookingRecord | null>(booking);
  useEffect(() => {
    bookingRef.current = booking;
  }, [booking]);

  useEffect(() => {
    if (!booking?.id) return;
    const handle = connectTrackingSocket(booking.id, {
      onTracking: (event) => {
        setTracking(event);
        const latestBooking = bookingRef.current;
        if (latestBooking && event.status !== latestBooking.status) {
          onBookingUpdated({ ...latestBooking, status: event.status });
        }
      },
      onStatusChange: (status) => {
        setWsStatus(status);
      },
    });

    return () => {
      handle.close();
    };
  }, [booking?.id, onBookingUpdated]);

  useEffect(() => {
    if (!booking?.id) return;
    if (booking.status === 'completed' || booking.status === 'cancelled') return;

    const timer = setInterval(() => {
      void refreshBookingState();
    }, 5000);
    return () => clearInterval(timer);
  }, [booking?.id, booking?.status, refreshBookingState]);

  if (!booking) {
    return (
      <View style={styles.emptyContainer}>
        <Navigation size={40} color="#94A3B8" />
        <Text style={styles.emptyTitle}>No Active Trip Selected</Text>
        <Text style={styles.emptySub}>
          Book a ride, parcel, or mini-truck from Home or pick a booking from History.
        </Text>
        <TouchableOpacity style={styles.primaryButton} onPress={onGoHome}>
          <Text style={styles.primaryButtonText}>Go to Book Ride</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const currentStepIndex = PROGRESS_STEPS.findIndex((s) => s.key === booking.status);
  const bookingCaptain = (booking as BookingWithCaptain).captain ?? null;
  const captainCandidate = candidates[0] ?? null;
  const canCancel =
    booking.status === 'searching' ||
    booking.status === 'assigned' ||
    booking.status === 'arriving';
  const amountDue = booking.finalFare ?? booking.estimatedFare;

  const handleFindCaptain = async () => {
    setError(null);
    setLoadingAction(true);
    try {
      const res = await findCaptain({ bookingId: booking.id, radiusKm: 5, maxCandidates: 5 });
      setCandidates(res.candidates);
      if (res.booking) onBookingUpdated(res.booking);
      setInfoMessage(
        res.candidates.length > 0
          ? `Found ${res.candidates.length} nearby captain(s)`
          : 'Searching nearby captains...'
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Matching request failed');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleCancelBooking = async () => {
    if (cancelReason.trim().length < 3) {
      setError('Please enter a cancellation reason (at least 3 characters)');
      return;
    }
    setError(null);
    setLoadingAction(true);
    try {
      const updated = await cancelBooking(booking.id, {
        reason: cancelReason.trim(),
      });
      onBookingUpdated(updated);
      setShowCancelBox(false);
      setInfoMessage('Booking cancelled');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to cancel booking');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleCreatePayment = async () => {
    setError(null);
    setLoadingAction(true);
    try {
      const payment = (await createPayment({
        bookingId: booking.id,
        amount: amountDue,
        currency: booking.currency || 'INR',
        method: paymentMethod,
      })) as PaymentRecord & {
        razorpayKeyId?: string;
        amountPaise?: number;
        upiIntentUrl?: string;
      };
      setCreatedPayment(payment);
      if (IS_DEV && payment.status !== 'paid') {
        setGatewayPaymentId(`pay_${payment.id.slice(0, 8)}`);
      }
      if (payment.status !== 'paid' && payment.method !== 'cash' && payment.method !== 'wallet') {
        setShowRazorpayModal(true);
      }
      setInfoMessage(
        payment.status === 'paid'
          ? `Payment completed (${payment.method.toUpperCase()})`
          : `Payment initiated (${payment.status.toUpperCase()}). Complete checkout to verify.`
      );
      await refreshBookingState();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Payment creation failed');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleRazorpayMessage = async (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        razorpay_payment_id?: string;
        razorpay_order_id?: string;
        razorpay_signature?: string;
        description?: string;
      };
      if (msg.type === 'razorpay_dismiss') {
        setShowRazorpayModal(false);
        return;
      }
      if (msg.type === 'razorpay_error') {
        setShowRazorpayModal(false);
        setError(msg.description || 'Razorpay payment failed or cancelled');
        return;
      }
      if (msg.type === 'razorpay_success' && createdPayment) {
        setShowRazorpayModal(false);
        setLoadingAction(true);
        try {
          const verified = await verifyPayment({
            paymentId: createdPayment.id,
            gatewayOrderId:
              msg.razorpay_order_id ||
              createdPayment.gatewayOrderId ||
              `order_${createdPayment.id.slice(0, 8)}`,
            gatewayPaymentId:
              msg.razorpay_payment_id || `pay_${createdPayment.id.slice(0, 8)}`,
            gatewaySignature: msg.razorpay_signature || 'rzp_test_verified',
          });
          setCreatedPayment(verified);
          setInfoMessage('Payment verified & auto-settled to Captain!');
          await refreshBookingState();
        } catch (err) {
          setError(err instanceof ApiClientError ? err.message : 'Payment verification failed');
        } finally {
          setLoadingAction(false);
        }
      }
    } catch {
      // ignore non-JSON messages
    }
  };

  const handleVerifyPayment = async () => {
    if (!createdPayment || !IS_DEV) return;
    setError(null);
    setLoadingAction(true);
    try {
      const verified = await verifyPayment({
        paymentId: createdPayment.id,
        gatewayOrderId: createdPayment.gatewayOrderId || `order_${createdPayment.id.slice(0, 8)}`,
        gatewayPaymentId: gatewayPaymentId.trim() || `pay_${createdPayment.id.slice(0, 8)}`,
        gatewaySignature: gatewaySignature.trim() || 'ekride_sig_verified',
      });
      setCreatedPayment(verified);
      setInfoMessage(`Payment verified: ${verified.status.toUpperCase()}`);
      await refreshBookingState();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Payment verification failed');
    } finally {
      setLoadingAction(false);
    }
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSubmitRating = async () => {
    setError(null);
    setLoadingAction(true);
    try {
      await submitRating({
        bookingId: booking.id,
        score: ratingScore,
        tags: selectedTags,
        comment: ratingComment.trim() || undefined,
      });
      setRatingSubmitted(true);
      setInfoMessage('Thank you! Your rating has been submitted.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not submit rating');
    } finally {
      setLoadingAction(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      {/* Header Summary */}
      <View style={styles.topHeader}>
        <View>
          <Text style={styles.bookingCode}>Booking #{booking.bookingCode}</Text>
          <Text style={styles.serviceMeta}>
            {booking.serviceType.toUpperCase()} • {booking.vehicleType.replace(/_/g, ' ')}
          </Text>
        </View>
        <View style={styles.wsPill}>
          <Radio
            size={13}
            color={wsStatus === 'connected' ? '#10B981' : wsStatus === 'connecting' ? '#F59E0B' : '#94A3B8'}
          />
          <Text style={styles.wsPillText}>WS: {wsStatus}</Text>
        </View>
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

      {/* Live Map View */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Live Map & Route</Text>
          <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
            <Text style={styles.liveChipText}>
              {tracking ? '● LIVE GPS' : 'ROUTE ACTIVE'}
            </Text>
          </Animated.View>
        </View>
        <EkrideMap
          pickup={{ lat: booking.pickupLat, lng: booking.pickupLng, label: 'Pickup' }}
          drop={{ lat: booking.dropLat, lng: booking.dropLng, label: 'Drop' }}
          captain={
            tracking
              ? { lat: tracking.lat, lng: tracking.lng, label: 'Captain' }
              : null
          }
          routeCoordinates={routeCoordinates}
          selectionMode="view"
          height={220}
        />
      </View>

      {/* Status Stepper */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Live Trip Progress</Text>
          <TouchableOpacity onPress={() => void refreshBookingState()} style={styles.iconRefresh}>
            <RefreshCw size={14} color="#2563EB" />
            <Text style={styles.linkText}>Sync</Text>
          </TouchableOpacity>
        </View>

        {booking.status === 'cancelled' ? (
          <View style={styles.cancelledBanner}>
            <XCircle size={20} color="#DC2626" />
            <View style={{ flex: 1 }}>
              <Text style={styles.cancelledTitle}>Booking Cancelled</Text>
              <Text style={styles.cancelledSub}>
                {booking.cancellationReason || `Cancelled by ${booking.cancelledBy ?? 'user'}`}
              </Text>
            </View>
          </View>
        ) : (
          <View style={styles.stepperWrap}>
            {PROGRESS_STEPS.map((step, idx) => {
              const reached = currentStepIndex >= idx;
              const isCurrent = currentStepIndex === idx;
              return (
                <View key={step.key} style={styles.stepItem}>
                  <View
                    style={[
                      styles.stepCircle,
                      reached && styles.stepCircleReached,
                      isCurrent && styles.stepCircleCurrent,
                    ]}
                  >
                    <Text style={[styles.stepNum, reached && styles.stepNumReached]}>
                      {idx + 1}
                    </Text>
                  </View>
                  <Text
                    style={[styles.stepLabel, isCurrent && styles.stepLabelCurrent]}
                    numberOfLines={1}
                  >
                    {step.label}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        {booking.status === 'searching' ? (
          <TouchableOpacity
            style={styles.outlineBtn}
            onPress={handleFindCaptain}
            disabled={loadingAction}
          >
            <Text style={styles.outlineBtnText}>Retry Find Nearby Captain</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* OTP Badges */}
      {booking.serviceType === 'parcel' ? (
        <View style={styles.otpRow}>
          <View style={styles.otpCard}>
            <Shield size={16} color="#2563EB" />
            <Text style={styles.otpCaption}>Parcel Pickup OTP</Text>
            <Text style={styles.otpValue}>{booking.parcelDetails?.pickupOtp ?? booking.rideOtp ?? '----'}</Text>
          </View>
          <View style={styles.otpCard}>
            <Shield size={16} color="#10B981" />
            <Text style={styles.otpCaption}>Parcel Delivery OTP</Text>
            <Text style={styles.otpValue}>{booking.parcelDetails?.deliveryOtp ?? '----'}</Text>
          </View>
        </View>
      ) : (
        <View style={styles.singleOtpCard}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Shield size={18} color="#2563EB" />
              <View>
                <Text style={styles.otpCaption}>Share Ride OTP with Captain</Text>
                <Text style={styles.mutedText}>Required before trip start</Text>
              </View>
            </View>
            {booking.rideOtp ? (
              <TouchableOpacity
                style={styles.waShareOtpBtn}
                onPress={() =>
                  void Linking.openURL(
                    `https://wa.me/?text=${encodeURIComponent(
                      `Ekride Ride OTP for Booking #${booking.bookingCode}: ${booking.rideOtp}`
                    )}`
                  )
                }
              >
                <MessageCircle size={13} color="#FFFFFF" />
                <Text style={styles.waShareOtpText}>Send OTP on WhatsApp</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <Text style={styles.otpValue}>{booking.rideOtp ?? '----'}</Text>
        </View>
      )}

      {/* Captain & Real-Time Telemetry Card */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Captain & Live Telemetry</Text>

        <View style={styles.captainRow}>
          <View style={styles.captainAvatar}>
            <UserCheck size={22} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.captainName}>
              {bookingCaptain?.fullName ||
                captainCandidate?.fullName ||
                (booking.captainId ? `Captain ${booking.captainId.slice(0, 8)}` : 'Assigning Captain...')}
            </Text>
            <Text style={styles.captainSub}>
              {bookingCaptain?.vehicleNumber
                ? `${bookingCaptain.vehicleNumber} • ${(bookingCaptain.vehicleType || booking.vehicleType).replace(/_/g, ' ')}`
                : captainCandidate?.vehicleNumber
                  ? `${captainCandidate.vehicleNumber} • ${captainCandidate.vehicleType.replace(/_/g, ' ')}`
                  : booking.vehicleType.replace(/_/g, ' ')}
            </Text>
          </View>
          <View style={styles.ratingBadge}>
            <Star size={14} color="#F59E0B" fill="#F59E0B" />
            <Text style={styles.ratingBadgeText}>
              {(bookingCaptain?.ratingAvg ?? captainCandidate?.ratingAvg ?? 5).toFixed(1)}
            </Text>
          </View>
        </View>

        {/* Live Telemetry Grid */}
        <View style={styles.telemetryGrid}>
          <View style={styles.telemetryBox}>
            <Navigation size={15} color="#2563EB" />
            <Text style={styles.telemetryLabel}>ETA</Text>
            <Text style={styles.telemetryValue}>
              {tracking?.etaMinutes !== null && tracking?.etaMinutes !== undefined
                ? `${tracking.etaMinutes} min`
                : captainCandidate?.etaMinutes
                  ? `${captainCandidate.etaMinutes} min`
                  : `${booking.estimatedDurationMin} min`}
            </Text>
          </View>
          <View style={styles.telemetryBox}>
            <Gauge size={15} color="#10B981" />
            <Text style={styles.telemetryLabel}>Speed</Text>
            <Text style={styles.telemetryValue}>
              {tracking?.speedKmh !== null && tracking?.speedKmh !== undefined
                ? `${Math.round(tracking.speedKmh)} km/h`
                : '-- km/h'}
            </Text>
          </View>
          <View style={styles.telemetryBox}>
            <Compass size={15} color="#F59E0B" />
            <Text style={styles.telemetryLabel}>Heading</Text>
            <Text style={styles.telemetryValue}>{formatHeadingCompass(tracking?.heading)}</Text>
          </View>
        </View>

        <View style={styles.coordsBanner}>
          <Text style={styles.coordsText}>
            Captain GPS:{' '}
            {tracking
              ? `${tracking.lat.toFixed(5)}, ${tracking.lng.toFixed(5)} (${tracking.distanceRemainingKm?.toFixed(1) ?? '--'} km left)`
              : 'Waiting for live WebSocket telemetry pings...'}
          </Text>
        </View>

        <View style={styles.routeSummary}>
          <Text style={styles.routeLine} numberOfLines={2}>
            <Text style={styles.routeTag}>PICKUP: </Text>
            {booking.pickupAddress}
          </Text>
          <Text style={styles.routeLine} numberOfLines={2}>
            <Text style={styles.routeTag}>DROP: </Text>
            {booking.dropAddress}
          </Text>
        </View>
      </View>

      {/* Cancel Booking Controls */}
      {canCancel ? (
        <View style={styles.card}>
          {!showCancelBox ? (
            <TouchableOpacity
              style={styles.cancelOutlineBtn}
              onPress={() => setShowCancelBox(true)}
            >
              <XCircle size={16} color="#DC2626" />
              <Text style={styles.cancelOutlineText}>Cancel Booking</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ gap: 10 }}>
              <Text style={styles.cardTitle}>Cancel Booking</Text>
              <TextInput
                style={styles.input}
                value={cancelReason}
                onChangeText={setCancelReason}
                placeholder="Reason for cancellation"
              />
              <View style={styles.twoCol}>
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => setShowCancelBox(false)}
                >
                  <Text style={styles.secondaryBtnText}>Keep Ride</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.dangerBtn}
                  onPress={handleCancelBooking}
                  disabled={loadingAction}
                >
                  <Text style={styles.dangerBtnText}>Confirm Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      ) : null}

      {/* Payment Checkout Card */}
      {booking.status !== 'cancelled' ? (
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <CreditCard size={18} color="#0F172A" />
              <Text style={styles.cardTitle}>Payment Checkout</Text>
            </View>
            <View
              style={[
                styles.statusBadge,
                booking.paymentStatus === 'paid' && styles.statusBadgePaid,
              ]}
            >
              <Text
                style={[
                  styles.statusBadgeText,
                  booking.paymentStatus === 'paid' && styles.statusBadgeTextPaid,
                ]}
              >
                {booking.paymentStatus.toUpperCase()}
              </Text>
            </View>
          </View>

          <Text style={styles.amountDue}>
            Amount: {booking.currency || 'INR'} {amountDue.toFixed(2)}
          </Text>

          {booking.paymentStatus !== 'paid' ? (
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {PAYMENT_METHODS.map((pm) => (
                  <TouchableOpacity
                    key={pm}
                    style={[styles.smallChip, paymentMethod === pm && styles.smallChipActive]}
                    onPress={() => setPaymentMethod(pm)}
                  >
                    <Text
                      style={[
                        styles.smallChipText,
                        paymentMethod === pm && styles.smallChipTextActive,
                      ]}
                    >
                      {pm.toUpperCase()}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {!createdPayment ? (
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={handleCreatePayment}
                  disabled={loadingAction}
                >
                  {loadingAction ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryButtonText}>
                      Pay {booking.currency || 'INR'} {amountDue.toFixed(2)} ({paymentMethod.toUpperCase()})
                    </Text>
                  )}
                </TouchableOpacity>
              ) : IS_DEV ? (
                <View style={styles.verifyBox}>
                  <Text style={styles.mutedText}>
                    Order ID: {createdPayment.gatewayOrderId || createdPayment.id} (Dev Verification)
                  </Text>
                  <TextInput
                    style={styles.input}
                    value={gatewayPaymentId}
                    onChangeText={setGatewayPaymentId}
                    placeholder="Gateway Payment ID"
                  />
                  <TextInput
                    style={styles.input}
                    value={gatewaySignature}
                    onChangeText={setGatewaySignature}
                    placeholder="Gateway Signature"
                  />
                  <TouchableOpacity
                    style={styles.successBtn}
                    onPress={handleVerifyPayment}
                    disabled={loadingAction}
                  >
                    <CheckCircle2 size={16} color="#FFFFFF" />
                    <Text style={styles.primaryButtonText}>Verify & Complete Payment</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.verifyBox}>
                  <Text style={styles.mutedText}>
                    Order: {createdPayment.gatewayOrderId || createdPayment.id} • Status:{' '}
                    {createdPayment.status.toUpperCase()}
                  </Text>
                  {createdPayment.method === 'cash' ? (
                    <Text style={styles.mutedText}>
                      Please pay cash directly to your captain upon trip completion.
                    </Text>
                  ) : (
                    <>
                      <TouchableOpacity
                        style={styles.primaryButton}
                        onPress={() => setShowRazorpayModal(true)}
                        disabled={loadingAction}
                      >
                        <CreditCard size={16} color="#FFFFFF" />
                        <Text style={styles.primaryButtonText}>Open Razorpay Checkout</Text>
                      </TouchableOpacity>

                      {createdPayment.upiIntentUrl ? (
                        <TouchableOpacity
                          style={styles.successBtn}
                          onPress={() => void Linking.openURL(createdPayment.upiIntentUrl!)}
                          disabled={loadingAction}
                        >
                          <Navigation size={16} color="#FFFFFF" />
                          <Text style={styles.primaryButtonText}>
                            Pay via PhonePe / GPay / UPI App
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </>
                  )}
                  <TouchableOpacity
                    style={styles.outlineBtn}
                    onPress={() => void refreshBookingState()}
                    disabled={loadingAction}
                  >
                    <Text style={styles.outlineBtnText}>Refresh Payment Status</Text>
                  </TouchableOpacity>
                </View>
              )}

              <Modal
                visible={showRazorpayModal && Boolean(createdPayment)}
                animationType="slide"
                onRequestClose={() => setShowRazorpayModal(false)}
              >
                <View style={{ flex: 1, backgroundColor: '#FFFFFF', paddingTop: 36 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      paddingHorizontal: 16,
                      paddingBottom: 10,
                      borderBottomWidth: 1,
                      borderBottomColor: '#E2E8F0',
                    }}
                  >
                    <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>
                      Ekride Razorpay Checkout
                    </Text>
                    <TouchableOpacity onPress={() => setShowRazorpayModal(false)}>
                      <Text style={{ fontSize: 14, fontWeight: '700', color: '#DC2626' }}>
                        Close
                      </Text>
                    </TouchableOpacity>
                  </View>
                  {createdPayment ? (
                    <WebView
                      originWhitelist={['*']}
                      javaScriptEnabled
                      domStorageEnabled
                      onMessage={(e) => void handleRazorpayMessage(e)}
                      onShouldStartLoadWithRequest={(req) => {
                        const u = req.url || '';
                        if (
                          u.startsWith('upi://') ||
                          u.startsWith('tez://') ||
                          u.startsWith('phonepe://') ||
                          u.startsWith('paytmmp://') ||
                          u.startsWith('bhim://')
                        ) {
                          void Linking.openURL(u);
                          return false;
                        }
                        return true;
                      }}
                      source={{
                        html: `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
</head>
<body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f8fafc;">
  <div style="text-align:center;padding:24px;">
    <h3 style="margin-bottom:8px;color:#0f172a;">Opening Razorpay Checkout...</h3>
    <p style="color:#64748b;font-size:14px;">Amount: INR ${amountDue.toFixed(2)}</p>
    <button onclick="openRzp()" style="margin-top:12px;background:#2563eb;color:#fff;border:none;padding:12px 20px;border-radius:10px;font-weight:700;font-size:15px;">Pay Now</button>
  </div>
  <script>
    function openRzp() {
      var orderId = ${JSON.stringify(
        createdPayment.gatewayOrderId && createdPayment.gatewayOrderId.startsWith('order_')
          ? createdPayment.gatewayOrderId
          : ''
      )};
      var options = {
        key: ${JSON.stringify(
          createdPayment.razorpayKeyId ||
            process.env.EXPO_PUBLIC_RAZORPAY_KEY_ID ||
            'rzp_test_UHwddT7n7f0BAl'
        )},
        amount: ${Math.round(amountDue * 100)},
        currency: ${JSON.stringify(booking.currency || 'INR')},
        name: "Ekride",
        description: ${JSON.stringify(`Booking #${booking.bookingCode}`)},
        theme: { color: "#059669" },
        handler: function (response) {
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
            type: "razorpay_success",
            razorpay_payment_id: response.razorpay_payment_id || "",
            razorpay_order_id: response.razorpay_order_id || "",
            razorpay_signature: response.razorpay_signature || "rzp_test_verified"
          }));
        },
        modal: {
          ondismiss: function () {
            window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: "razorpay_dismiss" }));
          }
        }
      };
      if (orderId && orderId.length > 14) {
        options.order_id = orderId;
      }
      var rzp = new Razorpay(options);
      rzp.on('payment.failed', function (resp) {
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
          type: "razorpay_error",
          description: (resp && resp.error && resp.error.description) || "Payment failed"
        }));
      });
      rzp.open();
    }
    window.onload = function() { setTimeout(openRzp, 300); };
  </script>
</body>
</html>`,
                      }}
                    />
                  ) : null}
                </View>
              </Modal>
            </>
          ) : (
            <View style={styles.paidConfirmRow}>
              <CheckCircle2 size={18} color="#059669" />
              <Text style={styles.paidConfirmText}>Payment completed via {booking.paymentMethod.toUpperCase()}</Text>
            </View>
          )}
        </View>
      ) : null}

      {/* Rating Submission Card */}
      {booking.status === 'completed' ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Rate Your Captain</Text>
          {ratingSubmitted ? (
            <View style={styles.paidConfirmRow}>
              <CheckCircle2 size={18} color="#059669" />
              <Text style={styles.paidConfirmText}>
                You rated this trip {ratingScore} / 5 stars.
              </Text>
            </View>
          ) : (
            <>
              <View style={styles.starsRow}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <TouchableOpacity key={star} onPress={() => setRatingScore(star)}>
                    <Star
                      size={30}
                      color={star <= ratingScore ? '#F59E0B' : '#CBD5E1'}
                      fill={star <= ratingScore ? '#F59E0B' : 'transparent'}
                    />
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.tagsWrap}>
                {RATING_TAGS.map((tag) => {
                  const active = selectedTags.includes(tag);
                  return (
                    <TouchableOpacity
                      key={tag}
                      style={[styles.smallChip, active && styles.smallChipActive]}
                      onPress={() => toggleTag(tag)}
                    >
                      <Text style={[styles.smallChipText, active && styles.smallChipTextActive]}>
                        {tag}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TextInput
                style={styles.input}
                value={ratingComment}
                onChangeText={setRatingComment}
                placeholder="Leave feedback for your captain (optional)"
              />

              <TouchableOpacity
                style={[styles.primaryButton, { marginTop: 10 }]}
                onPress={handleSubmitRating}
                disabled={loadingAction}
              >
                <Text style={styles.primaryButtonText}>Submit Rating</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 28,
    backgroundColor: '#F8FAFC',
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 12,
  },
  emptySub: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 18,
    lineHeight: 19,
  },
  topHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  bookingCode: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  serviceMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
    textTransform: 'capitalize',
  },
  wsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  wsPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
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
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  iconRefresh: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#2563EB',
  },
  stepperWrap: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  stepItem: {
    alignItems: 'center',
    flex: 1,
  },
  stepCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleReached: {
    backgroundColor: '#10B981',
  },
  stepCircleCurrent: {
    backgroundColor: '#2563EB',
  },
  stepNum: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  stepNumReached: {
    color: '#FFFFFF',
  },
  stepLabel: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
  },
  stepLabelCurrent: {
    fontWeight: '800',
    color: '#2563EB',
  },
  cancelledBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    padding: 12,
  },
  cancelledTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#B91C1C',
  },
  cancelledSub: {
    fontSize: 12,
    color: '#7F1D1D',
  },
  outlineBtn: {
    marginTop: 14,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtnText: {
    color: '#2563EB',
    fontWeight: '700',
    fontSize: 13,
  },
  otpRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  otpCard: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
    gap: 4,
  },
  singleOtpCard: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 14,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  otpCaption: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E3A8A',
  },
  otpValue: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 3,
    color: '#1D4ED8',
  },
  captainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  captainAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  captainName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  captainSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  ratingBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  telemetryGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  telemetryBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 10,
    alignItems: 'center',
    gap: 3,
  },
  telemetryLabel: {
    fontSize: 11,
    color: '#64748B',
  },
  telemetryValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  coordsBanner: {
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    padding: 8,
    marginBottom: 10,
  },
  coordsText: {
    fontSize: 11,
    color: '#334155',
    fontWeight: '600',
  },
  routeSummary: {
    gap: 4,
  },
  routeLine: {
    fontSize: 12,
    color: '#475569',
  },
  routeTag: {
    fontWeight: '800',
    color: '#0F172A',
  },
  cancelOutlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
  },
  cancelOutlineText: {
    color: '#DC2626',
    fontWeight: '700',
    fontSize: 14,
  },
  twoCol: {
    flexDirection: 'row',
    gap: 10,
  },
  secondaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: '#0F172A',
    fontWeight: '700',
  },
  dangerBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#FEF3C7',
  },
  statusBadgePaid: {
    backgroundColor: '#D1FAE5',
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#92400E',
  },
  statusBadgeTextPaid: {
    color: '#065F46',
  },
  amountDue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
  },
  chipRow: {
    gap: 8,
    paddingVertical: 8,
  },
  smallChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  smallChipActive: {
    backgroundColor: '#2563EB',
    borderColor: '#2563EB',
  },
  smallChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  smallChipTextActive: {
    color: '#FFFFFF',
  },
  primaryButton: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    marginTop: 6,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  verifyBox: {
    gap: 8,
    marginTop: 8,
  },
  successBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#10B981',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  paidConfirmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    padding: 12,
    borderRadius: 10,
  },
  paidConfirmText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
  },
  starsRow: {
    flexDirection: 'row',
    gap: 12,
    marginVertical: 10,
  },
  tagsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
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
  mutedText: {
    fontSize: 12,
    color: '#64748B',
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
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  infoText: {
    color: '#1D4ED8',
    fontSize: 12,
    fontWeight: '600',
  },
  liveChipText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#16A34A',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  waShareOtpBtn: {
    marginTop: 8,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#16A34A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  waShareOtpText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
});
