import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import {
  CheckCircle2,
  KeyRound,
  MapPin,
  Navigation,
  Package,
  Radio,
  Truck,
  XCircle,
} from 'lucide-react-native';
import {
  SLA_TARGETS,
  type BookingRecord,
  type BookingStatus,
} from '@ekride/shared';
import {
  ApiClientError,
  cancelBooking,
  getBooking,
  updateBookingStatus,
  updateCaptainLocation,
  verifyParcelDeliveryOtp,
  verifyParcelPickupOtp,
} from '../services/api';
import { EkrideMap } from '../components/EkrideMap';
import { fetchRouteCoordinates, openGoogleMapsNavigation } from '../services/geo';

interface ActiveTripScreenProps {
  booking: BookingRecord | null;
  onBookingUpdated: (booking: BookingRecord | null) => void;
  onBackToDashboard: () => void;
}

const TRIP_STAGES: { key: BookingStatus; label: string }[] = [
  { key: 'assigned', label: 'Assigned' },
  { key: 'arriving', label: 'Arriving' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'completed', label: 'Completed' },
];

export function ActiveTripScreen({
  booking,
  onBookingUpdated,
  onBackToDashboard,
}: ActiveTripScreenProps) {
  const [otpInput, setOtpInput] = useState('');
  const [proofPhotoUrl, setProofPhotoUrl] = useState('');
  const [loadingAction, setLoadingAction] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Telemetry state (3-second location emission)
  const [pingCount, setPingCount] = useState(0);
  const [lastPingAt, setLastPingAt] = useState<string | null>(null);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const latestCoordsRef = useRef<{
    lat: number;
    lng: number;
    heading?: number;
    speedKmh?: number;
    accuracyM?: number;
  }>({
    lat: booking?.pickupLat ?? 12.9716,
    lng: booking?.pickupLng ?? 77.5946,
    heading: 0,
    speedKmh: 0,
  });
  const [routeCoordinates, setRouteCoordinates] = useState<[number, number][]>([]);

  useEffect(() => {
    if (!booking) return;
    void fetchRouteCoordinates(
      { lat: booking.pickupLat, lng: booking.pickupLng },
      { lat: booking.dropLat, lng: booking.dropLng }
    ).then((res) => {
      setRouteCoordinates(res.coordinates);
    });
  }, [booking?.id, booking?.pickupLat, booking?.pickupLng, booking?.dropLat, booking?.dropLng]);

  const isTripActive =
    Boolean(booking) &&
    booking?.status !== 'completed' &&
    booking?.status !== 'cancelled';

  const emitLocationPing = useCallback(async () => {
    if (!booking?.id || !isTripActive) return;

    try {
      const current = latestCoordsRef.current;
      await updateCaptainLocation({
        bookingId: booking.id,
        lat: current.lat,
        lng: current.lng,
        heading: current.heading,
        speedKmh: current.speedKmh,
        accuracyM: current.accuracyM,
        timestamp: new Date().toISOString(),
      });
      setPingCount((c) => c + 1);
      setLastPingAt(new Date().toLocaleTimeString());
      setTelemetryError(null);
    } catch (err) {
      setTelemetryError(
        err instanceof ApiClientError ? err.message : 'Location ping failed'
      );
    }
  }, [booking?.id, isTripActive]);

  // Watch GPS & emit location every 3000ms (SLA_TARGETS.TRACKING_INTERVAL_MS)
  useEffect(() => {
    if (!booking?.id || !isTripActive) return;

    let locationSub: Location.LocationSubscription | null = null;
    let mounted = true;

    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === 'granted' && mounted) {
          const initial = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          });
          latestCoordsRef.current = {
            lat: initial.coords.latitude,
            lng: initial.coords.longitude,
            heading: initial.coords.heading !== null && initial.coords.heading >= 0 ? initial.coords.heading : undefined,
            speedKmh:
              initial.coords.speed !== null && initial.coords.speed >= 0
                ? Number((initial.coords.speed * 3.6).toFixed(1))
                : undefined,
            accuracyM: initial.coords.accuracy ?? undefined,
          };

          locationSub = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.High,
              timeInterval: SLA_TARGETS.TRACKING_INTERVAL_MS,
              distanceInterval: 1,
            },
            (pos) => {
              latestCoordsRef.current = {
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                heading:
                  pos.coords.heading !== null && pos.coords.heading >= 0
                    ? pos.coords.heading
                    : undefined,
                speedKmh:
                  pos.coords.speed !== null && pos.coords.speed >= 0
                    ? Number((pos.coords.speed * 3.6).toFixed(1))
                    : undefined,
                accuracyM: pos.coords.accuracy ?? undefined,
              };
            }
          );
        }
      } catch {
        // Fallback coordinates in latestCoordsRef remain valid for 3s telemetry
      }
    })();

    // Immediate initial ping + strict 3000ms heartbeat interval
    void emitLocationPing();
    const intervalId = setInterval(() => {
      void emitLocationPing();
    }, SLA_TARGETS.TRACKING_INTERVAL_MS);

    return () => {
      mounted = false;
      clearInterval(intervalId);
      locationSub?.remove();
    };
  }, [booking?.id, isTripActive, emitLocationPing]);

  if (!booking) {
    return (
      <View style={styles.emptyContainer}>
        <Navigation size={42} color="#94A3B8" />
        <Text style={styles.emptyTitle}>No Active Trip</Text>
        <Text style={styles.emptySub}>
          Go online and accept a Ride, Parcel, or Mini-Truck request from the Duty & Earnings tab.
        </Text>
        <TouchableOpacity style={styles.primaryButton} onPress={onBackToDashboard}>
          <Text style={styles.primaryButtonText}>Go to Requests</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const stageIdx = TRIP_STAGES.findIndex((s) => s.key === booking.status);

  const handleMarkArriving = async () => {
    setError(null);
    setInfoMessage(null);
    setLoadingAction(true);
    try {
      const updated = await updateBookingStatus(booking.id, { status: 'arriving' });
      onBookingUpdated(updated);
      setInfoMessage('Status updated to Arriving at pickup');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update status');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleVerifyPickupOtp = async () => {
    const cleanOtp = otpInput.trim();
    if (!/^[0-9]{4,6}$/.test(cleanOtp)) {
      setError('Enter the valid 4-6 digit OTP from customer/sender');
      return;
    }
    setError(null);
    setInfoMessage(null);
    setLoadingAction(true);
    try {
      let updated: BookingRecord;
      if (booking.serviceType === 'parcel') {
        updated = await verifyParcelPickupOtp({
          bookingId: booking.id,
          stage: 'pickup',
          otp: cleanOtp,
          proofPhotoUrl: proofPhotoUrl.trim() || undefined,
        });
      } else {
        updated = await updateBookingStatus(booking.id, {
          status: 'picked_up',
          otp: cleanOtp,
        });
      }
      onBookingUpdated(updated);
      setOtpInput('');
      setProofPhotoUrl('');
      setInfoMessage('OTP verified! Customer / parcel picked up.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'OTP verification failed');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleStartTransit = async () => {
    setError(null);
    setInfoMessage(null);
    setLoadingAction(true);
    try {
      const updated = await updateBookingStatus(booking.id, { status: 'in_transit' });
      onBookingUpdated(updated);
      setInfoMessage('Trip is now In Transit to drop location');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to start transit');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleCompleteOrDeliveryOtp = async () => {
    setError(null);
    setInfoMessage(null);
    setLoadingAction(true);
    try {
      let updated: BookingRecord;
      if (booking.serviceType === 'parcel') {
        const cleanOtp = otpInput.trim();
        if (!/^[0-9]{4,6}$/.test(cleanOtp)) {
          setError('Enter the 4-6 digit Delivery OTP from recipient');
          setLoadingAction(false);
          return;
        }
        updated = await verifyParcelDeliveryOtp({
          bookingId: booking.id,
          stage: 'delivery',
          otp: cleanOtp,
          proofPhotoUrl: proofPhotoUrl.trim() || undefined,
        });
      } else {
        updated = await updateBookingStatus(booking.id, {
          status: 'completed',
          actualDistanceKm: booking.estimatedDistanceKm,
          actualDurationMin: booking.estimatedDurationMin,
        });
      }
      onBookingUpdated(updated);
      setOtpInput('');
      setProofPhotoUrl('');
      setInfoMessage('Trip completed! Earnings credited.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not complete trip');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleRefreshBooking = async () => {
    try {
      const latest = await getBooking(booking.id);
      onBookingUpdated(latest);
    } catch {
      // Ignore refresh failure
    }
  };

  const handleCancelTrip = async () => {
    setError(null);
    setLoadingAction(true);
    try {
      const cancelled = await cancelBooking(booking.id, {
        reason: 'Captain unable to reach pickup',
      });
      onBookingUpdated(cancelled);
      setInfoMessage('Trip cancelled');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to cancel trip');
    } finally {
      setLoadingAction(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      {/* Live 3-Second Location Telemetry Banner */}
      <View style={[styles.telemetryBanner, !isTripActive && styles.telemetryInactive]}>
        <Radio size={18} color="#FFFFFF" />
        <View style={{ flex: 1 }}>
          <Text style={styles.telemetryTitle}>
            {isTripActive
              ? `Live GPS Broadcast Active (${SLA_TARGETS.TRACKING_INTERVAL_MS / 1000}s interval)`
              : 'Live GPS Broadcast Stopped'}
          </Text>
          <Text style={styles.telemetrySub}>
            Pings sent: {pingCount} {lastPingAt ? `• Last: ${lastPingAt}` : ''}
            {telemetryError ? ` • Warning: ${telemetryError}` : ''}
          </Text>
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

      {/* Live Navigation Map */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Live Trip Map</Text>
          <TouchableOpacity
            style={styles.gmapsNavBtn}
            onPress={() => {
              const goingToPickup =
                booking.status === 'assigned' || booking.status === 'arriving';
              const dest = goingToPickup
                ? { lat: booking.pickupLat, lng: booking.pickupLng }
                : { lat: booking.dropLat, lng: booking.dropLng };
              openGoogleMapsNavigation(latestCoordsRef.current, dest);
            }}
          >
            <Navigation size={13} color="#FFFFFF" />
            <Text style={styles.gmapsNavText}>Google Maps</Text>
          </TouchableOpacity>
        </View>
        <EkrideMap
          pickup={{ lat: booking.pickupLat, lng: booking.pickupLng, label: 'Pickup' }}
          drop={{ lat: booking.dropLat, lng: booking.dropLng, label: 'Drop' }}
          captain={latestCoordsRef.current}
          routeCoordinates={routeCoordinates}
          height={215}
        />
      </View>

      {/* Trip Header & Stepper */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View>
            <Text style={styles.bookingCode}>Trip #{booking.bookingCode}</Text>
            <Text style={styles.serviceMeta}>
              {booking.serviceType.toUpperCase()} • {booking.vehicleType.replace(/_/g, ' ')}
            </Text>
          </View>
          <TouchableOpacity onPress={() => void handleRefreshBooking()}>
            <Text style={styles.syncLink}>Sync</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.stepperRow}>
          {TRIP_STAGES.map((stage, idx) => {
            const reached = stageIdx >= idx;
            const current = stageIdx === idx;
            return (
              <View key={stage.key} style={styles.stepItem}>
                <View
                  style={[
                    styles.stepCircle,
                    reached && styles.stepCircleReached,
                    current && styles.stepCircleCurrent,
                  ]}
                >
                  <Text style={[styles.stepNum, reached && styles.stepNumReached]}>
                    {idx + 1}
                  </Text>
                </View>
                <Text style={[styles.stepLabel, current && styles.stepLabelCurrent]}>
                  {stage.label}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      {/* Route & Fare Info */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Route & Cargo Details</Text>
        <View style={styles.routeBlock}>
          <View style={styles.routeRow}>
            <MapPin size={16} color="#059669" />
            <View style={{ flex: 1 }}>
              <Text style={styles.routeLabel}>PICKUP</Text>
              <Text style={styles.routeAddr}>{booking.pickupAddress}</Text>
            </View>
          </View>
          <View style={styles.routeRow}>
            <MapPin size={16} color="#DC2626" />
            <View style={{ flex: 1 }}>
              <Text style={styles.routeLabel}>DROP</Text>
              <Text style={styles.routeAddr}>{booking.dropAddress}</Text>
            </View>
          </View>
        </View>

        <View style={styles.fareStrip}>
          <Text style={styles.fareStripText}>
            Est. Distance: {booking.estimatedDistanceKm.toFixed(1)} km
          </Text>
          <Text style={styles.fareStripAmount}>
            Fare: {booking.currency} {(booking.finalFare ?? booking.estimatedFare).toFixed(2)}
          </Text>
        </View>

        {booking.parcelDetails ? (
          <View style={styles.extraDetailsBox}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <Package size={15} color="#F97316" />
              <Text style={styles.extraTitle}>Parcel Info</Text>
            </View>
            <Text style={styles.extraText}>
              Sender: {booking.parcelDetails.senderName} ({booking.parcelDetails.senderPhone})
            </Text>
            <Text style={styles.extraText}>
              Recipient: {booking.parcelDetails.recipientName} ({booking.parcelDetails.recipientPhone})
            </Text>
            <Text style={styles.extraText}>
              {booking.parcelDetails.packageCategory} • {booking.parcelDetails.weightKg} kg
              {booking.parcelDetails.isFragile ? ' • FRAGILE' : ''}
            </Text>
          </View>
        ) : null}

        {booking.truckDetails ? (
          <View style={styles.extraDetailsBox}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <Truck size={15} color="#2563EB" />
              <Text style={styles.extraTitle}>Truck Cargo Info</Text>
            </View>
            <Text style={styles.extraText}>{booking.truckDetails.cargoDescription}</Text>
            <Text style={styles.extraText}>
              Helpers: {booking.truckDetails.helperCount} • Pickup Floor:{' '}
              {booking.truckDetails.pickupFloor} (Lift: {booking.truckDetails.hasLiftPickup ? 'Yes' : 'No'}) •
              Drop Floor: {booking.truckDetails.dropFloor} (Lift: {booking.truckDetails.hasLiftDrop ? 'Yes' : 'No'})
            </Text>
          </View>
        ) : null}
      </View>

      {/* Stage Action Controls */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Trip Stage Controls</Text>

        {booking.status === 'assigned' ? (
          <TouchableOpacity
            style={[styles.primaryButton, loadingAction && styles.disabledButton]}
            onPress={handleMarkArriving}
            disabled={loadingAction}
          >
            {loadingAction ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryButtonText}>Mark Arriving at Pickup</Text>
            )}
          </TouchableOpacity>
        ) : null}

        {booking.status === 'arriving' ? (
          <View style={{ gap: 10 }}>
            <Text style={styles.controlHint}>
              {booking.serviceType === 'parcel'
                ? 'Ask sender for the Parcel Pickup OTP to confirm collection.'
                : 'Ask customer for the Ride OTP to verify & pick up.'}
            </Text>
            <View style={styles.otpRow}>
              <KeyRound size={18} color="#475569" />
              <TextInput
                style={styles.otpField}
                value={otpInput}
                onChangeText={(t) => setOtpInput(t.replace(/[^0-9]/g, ''))}
                placeholder={
                  booking.serviceType === 'parcel' ? 'Enter Pickup OTP' : 'Enter Ride OTP'
                }
                keyboardType="number-pad"
                maxLength={6}
              />
            </View>
            {booking.serviceType === 'parcel' ? (
              <TextInput
                style={styles.input}
                value={proofPhotoUrl}
                onChangeText={setProofPhotoUrl}
                placeholder="Pickup proof photo URL (optional)"
              />
            ) : null}
            <TouchableOpacity
              style={[styles.primaryButton, loadingAction && styles.disabledButton]}
              onPress={handleVerifyPickupOtp}
              disabled={loadingAction}
            >
              {loadingAction ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryButtonText}>
                  {booking.serviceType === 'parcel'
                    ? 'Verify Pickup OTP'
                    : 'Verify Ride OTP & Pick Up'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        ) : null}

        {booking.status === 'picked_up' ? (
          <TouchableOpacity
            style={[styles.primaryButton, loadingAction && styles.disabledButton]}
            onPress={handleStartTransit}
            disabled={loadingAction}
          >
            {loadingAction ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryButtonText}>Start Trip / In Transit</Text>
            )}
          </TouchableOpacity>
        ) : null}

        {booking.status === 'in_transit' ? (
          <View style={{ gap: 10 }}>
            {booking.serviceType === 'parcel' ? (
              <>
                <Text style={styles.controlHint}>
                  Ask recipient for the Parcel Delivery OTP to complete delivery.
                </Text>
                <View style={styles.otpRow}>
                  <KeyRound size={18} color="#475569" />
                  <TextInput
                    style={styles.otpField}
                    value={otpInput}
                    onChangeText={(t) => setOtpInput(t.replace(/[^0-9]/g, ''))}
                    placeholder="Enter Delivery OTP"
                    keyboardType="number-pad"
                    maxLength={6}
                  />
                </View>
                <TextInput
                  style={styles.input}
                  value={proofPhotoUrl}
                  onChangeText={setProofPhotoUrl}
                  placeholder="Delivery proof photo URL (optional)"
                />
              </>
            ) : null}
            <TouchableOpacity
              style={[styles.completeBtn, loadingAction && styles.disabledButton]}
              onPress={handleCompleteOrDeliveryOtp}
              disabled={loadingAction}
            >
              {loadingAction ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <CheckCircle2 size={18} color="#FFFFFF" />
                  <Text style={styles.primaryButtonText}>
                    {booking.serviceType === 'parcel'
                      ? 'Verify Delivery OTP & Complete'
                      : 'Complete Trip'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        ) : null}

        {booking.status === 'completed' ? (
          <View style={{ gap: 12 }}>
            <View style={styles.completedBox}>
              <CheckCircle2 size={22} color="#059669" />
              <View style={{ flex: 1 }}>
                <Text style={styles.completedTitle}>Trip Completed Successfully</Text>
                <Text style={styles.completedSub}>
                  Fare: {booking.currency}{' '}
                  {(booking.finalFare ?? booking.estimatedFare).toFixed(2)} • Payment:{' '}
                  {booking.paymentStatus.toUpperCase()}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => {
                onBookingUpdated(null);
                onBackToDashboard();
              }}
            >
              <Text style={styles.primaryButtonText}>Back to Earnings & Requests</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {booking.status === 'cancelled' ? (
          <View style={{ gap: 12 }}>
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>
                Trip Cancelled ({booking.cancellationReason || 'Cancelled'})
              </Text>
            </View>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => {
                onBookingUpdated(null);
                onBackToDashboard();
              }}
            >
              <Text style={styles.primaryButtonText}>Return to Requests</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {booking.status === 'assigned' || booking.status === 'arriving' ? (
          <TouchableOpacity
            style={styles.cancelLinkBtn}
            onPress={handleCancelTrip}
            disabled={loadingAction}
          >
            <XCircle size={15} color="#DC2626" />
            <Text style={styles.cancelLinkText}>Cancel Trip</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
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
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  telemetryBanner: {
    backgroundColor: '#059669',
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  telemetryInactive: {
    backgroundColor: '#475569',
  },
  telemetryTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  telemetrySub: {
    color: '#ECFDF5',
    fontSize: 11,
    marginTop: 2,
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
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 10,
  },
  bookingCode: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  serviceMeta: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  syncLink: {
    fontSize: 13,
    fontWeight: '700',
    color: '#059669',
  },
  stepperRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  stepItem: {
    flex: 1,
    alignItems: 'center',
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
    backgroundColor: '#0F172A',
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
    color: '#0F172A',
    fontWeight: '800',
  },
  routeBlock: {
    gap: 10,
  },
  routeRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
  },
  routeLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
  },
  routeAddr: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
  },
  fareStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  fareStripText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  fareStripAmount: {
    fontSize: 14,
    fontWeight: '800',
    color: '#059669',
  },
  extraDetailsBox: {
    marginTop: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  extraTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
  },
  extraText: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
  },
  controlHint: {
    fontSize: 13,
    color: '#475569',
  },
  otpRow: {
    height: 48,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  otpField: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 3,
    color: '#0F172A',
  },
  input: {
    height: 44,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    backgroundColor: '#F8FAFC',
    fontSize: 13,
    color: '#0F172A',
  },
  primaryButton: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  completeBtn: {
    height: 50,
    borderRadius: 12,
    backgroundColor: '#0F172A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  disabledButton: {
    opacity: 0.65,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
  },
  completedBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#ECFDF5',
    padding: 12,
    borderRadius: 12,
  },
  completedTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#065F46',
  },
  completedSub: {
    fontSize: 12,
    color: '#047857',
    marginTop: 2,
  },
  cancelLinkBtn: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  cancelLinkText: {
    color: '#DC2626',
    fontWeight: '700',
    fontSize: 13,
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
  gmapsNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#2563EB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  gmapsNavText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
});
