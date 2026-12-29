import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Linking,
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
  Bike,
  Bookmark,
  Car,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Package,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Truck,
} from 'lucide-react-native';
import {
  bookTruckSchema,
  createBookingSchema,
  createParcelSchema,
  fareEstimateSchema,
  PAYMENT_METHODS,
  SERVICE_TYPES,
  type BookingRecord,
  type FareEstimateBreakdown,
  type MatchedCaptainCandidate,
  type PaymentMethod,
  type ServiceType,
  type TruckVehicle,
  type UserAddress,
  type VehicleType,
} from '@ekride/shared';
import {
  ApiClientError,
  bookTruck,
  createBooking,
  createParcelBooking,
  estimateFare,
  findCaptain,
  getActiveStickerAds,
  getActiveZones,
  getSavedAddresses,
  getTruckVehicles,
  saveAddress,
  type CityZoneInfo,
  type StickerAdItem,
} from '../services/api';
import { EkrideMap } from '../components/EkrideMap';
import {
  fetchRouteAndDistance,
  reverseGeocode,
  searchPlaces,
  type PlaceSuggestion,
} from '../services/geo';

interface HomeScreenProps {
  userPhone?: string;
  userName?: string | null;
  onBookingCreated: (booking: BookingRecord, candidates: MatchedCaptainCandidate[]) => void;
}

const SERVICE_META: Record<
  ServiceType,
  { label: string; defaultVehicle: VehicleType; vehicles: { type: VehicleType; label: string }[] }
> = {
  bike: {
    label: 'Bike',
    defaultVehicle: 'bike_standard',
    vehicles: [
      { type: 'bike_standard', label: 'Bike Moto' },
      { type: 'bike_ev', label: 'Bike EV' },
    ],
  },
  auto: {
    label: 'Auto',
    defaultVehicle: 'auto_standard',
    vehicles: [{ type: 'auto_standard', label: 'Auto Standard' }],
  },
  cab: {
    label: 'Cab',
    defaultVehicle: 'cab_mini',
    vehicles: [
      { type: 'cab_mini', label: 'Mini' },
      { type: 'cab_sedan', label: 'Sedan' },
      { type: 'cab_suv', label: 'SUV' },
    ],
  },
  parcel: {
    label: 'Parcel',
    defaultVehicle: 'parcel_2w',
    vehicles: [
      { type: 'parcel_2w', label: '2W Express' },
      { type: 'parcel_3w', label: '3W Cargo' },
    ],
  },
  truck: {
    label: 'Truck',
    defaultVehicle: 'truck_tata_ace',
    vehicles: [
      { type: 'truck_tata_ace', label: 'Tata Ace (750kg)' },
      { type: 'truck_8ft', label: '8ft Pickup (1200kg)' },
      { type: 'truck_14ft', label: '14ft Eicher (3500kg)' },
      { type: 'truck_17ft', label: '17ft Truck (5000kg)' },
    ],
  },
};

const PARCEL_CATEGORIES = ['Documents', 'Electronics', 'Food', 'Apparel', 'Groceries', 'Other'];

const QUICK_ROUTES = [
  {
    label: 'Indiranagar → Koramangala',
    city: 'Bengaluru',
    pickupAddress: '100 Feet Road, Indiranagar, Bengaluru',
    pickupLat: 12.9784,
    pickupLng: 77.6408,
    dropAddress: '80 Feet Road, Koramangala 4th Block, Bengaluru',
    dropLat: 12.9352,
    dropLng: 77.6245,
  },
  {
    label: 'MG Road → Whitefield',
    city: 'Bengaluru',
    pickupAddress: 'MG Road Metro Station, Bengaluru',
    pickupLat: 12.9756,
    pickupLng: 77.6066,
    dropAddress: 'ITPL Main Road, Whitefield, Bengaluru',
    dropLat: 12.9855,
    dropLng: 77.7364,
  },
];

function renderServiceIcon(service: ServiceType, active: boolean) {
  const color = active ? '#FFFFFF' : '#475569';
  switch (service) {
    case 'bike':
      return <Bike size={18} color={color} />;
    case 'auto':
      return <Navigation size={18} color={color} />;
    case 'cab':
      return <Car size={18} color={color} />;
    case 'parcel':
      return <Package size={18} color={color} />;
    case 'truck':
      return <Truck size={18} color={color} />;
  }
}

export function HomeScreen({ userPhone, userName, onBookingCreated }: HomeScreenProps) {
  const [serviceType, setServiceType] = useState<ServiceType>('bike');
  const [vehicleType, setVehicleType] = useState<VehicleType>('bike_standard');

  // Location & Saved Addresses
  const [city, setCity] = useState('Bengaluru');
  const [pickupAddress, setPickupAddress] = useState('100 Feet Road, Indiranagar, Bengaluru');
  const [pickupLat, setPickupLat] = useState('12.9784');
  const [pickupLng, setPickupLng] = useState('77.6408');
  const [dropAddress, setDropAddress] = useState('80 Feet Road, Koramangala, Bengaluru');
  const [dropLat, setDropLat] = useState('12.9352');
  const [dropLng, setDropLng] = useState('77.6245');
  const [addressTarget, setAddressTarget] = useState<'pickup' | 'drop'>('drop');
  const [savedAddresses, setSavedAddresses] = useState<UserAddress[]>([]);
  const [loadingAddresses, setLoadingAddresses] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  // Parcel fields
  const [senderName, setSenderName] = useState(userName || 'Ekride Sender');
  const [senderPhone, setSenderPhone] = useState(userPhone || '9876543210');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [packageCategory, setPackageCategory] = useState('Documents');
  const [packageDescription, setPackageDescription] = useState('');
  const [weightKg, setWeightKg] = useState('2');
  const [declaredValue, setDeclaredValue] = useState('500');
  const [isFragile, setIsFragile] = useState(false);
  const [requiresSignature, setRequiresSignature] = useState(false);

  // Truck fields
  const [truckVehicles, setTruckVehicles] = useState<TruckVehicle[]>([]);
  const [loadingTrucks, setLoadingTrucks] = useState(false);
  const [cargoDescription, setCargoDescription] = useState('');
  const [estimatedWeightKg, setEstimatedWeightKg] = useState('450');
  const [helperCount, setHelperCount] = useState(1);
  const [pickupFloor, setPickupFloor] = useState(0);
  const [dropFloor, setDropFloor] = useState(0);
  const [hasLiftPickup, setHasLiftPickup] = useState(false);
  const [hasLiftDrop, setHasLiftDrop] = useState(false);
  const [loadingUnloadingNotes, setLoadingUnloadingNotes] = useState('');

  // Fare & Booking
  const [couponCode, setCouponCode] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi');
  const [fareEstimate, setFareEstimate] = useState<FareEstimateBreakdown | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [bookingLoading, setBookingLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Interactive Map, Route & Place Search
  const [mapSelectionMode, setMapSelectionMode] = useState<'pickup' | 'drop' | 'view'>('drop');
  const [routeCoordinates, setRouteCoordinates] = useState<[number, number][]>([]);
  const [routeDistanceKm, setRouteDistanceKm] = useState<number | null>(null);
  const [routeDurationMin, setRouteDurationMin] = useState<number | null>(null);
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<PlaceSuggestion[]>([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [activeZones, setActiveZones] = useState<CityZoneInfo[]>([]);
  const [stickerAds, setStickerAds] = useState<StickerAdItem[]>([]);
  const farePulseAnim = useRef(new Animated.Value(1)).current;

  const loadAddressesAndTrucks = useCallback(async () => {
    setLoadingAddresses(true);
    setLoadingTrucks(true);
    try {
      const [addrs, trucks, zones, ads] = await Promise.all([
        getSavedAddresses().catch(() => []),
        getTruckVehicles().catch(() => []),
        getActiveZones().catch(() => []),
        getActiveStickerAds().catch(() => []),
      ]);
      setSavedAddresses(addrs);
      setTruckVehicles(trucks);
      setActiveZones(zones);
      setStickerAds(ads);
      const lockedZone = zones.find((z) => z.lockExclusive && z.isActive);
      if (lockedZone) {
        setCity(lockedZone.city);
        setPickupAddress(`${lockedZone.city} Center`);
        setPickupLat(lockedZone.centerLat.toFixed(6));
        setPickupLng(lockedZone.centerLng.toFixed(6));
        setDropAddress(`${lockedZone.city} Station Road`);
        setDropLat((lockedZone.centerLat + 0.012).toFixed(6));
        setDropLng((lockedZone.centerLng + 0.012).toFixed(6));
      }
    } finally {
      setLoadingAddresses(false);
      setLoadingTrucks(false);
    }
  }, []);

  useEffect(() => {
    void loadAddressesAndTrucks();
  }, [loadAddressesAndTrucks]);

  const selectedTruckMeta = useMemo(
    () => truckVehicles.find((t) => t.vehicleType === vehicleType) ?? null,
    [truckVehicles, vehicleType]
  );

  const handleServiceChange = (nextService: ServiceType) => {
    setServiceType(nextService);
    const defaultVeh =
      nextService === 'truck' && truckVehicles.length > 0
        ? truckVehicles[0].vehicleType
        : SERVICE_META[nextService].defaultVehicle;
    setVehicleType(defaultVeh);
    setError(null);
  };

  const handleUseCurrentLocation = async () => {
    setLocatingGps(true);
    setError(null);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setError('Location permission denied. Enter pickup coordinates or select a saved address.');
        return;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      setPickupLat(lat.toFixed(6));
      setPickupLng(lng.toFixed(6));

      try {
        const places = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
        if (places.length > 0) {
          const p = places[0];
          const formatted = [p.name, p.street, p.district, p.city].filter(Boolean).join(', ');
          if (formatted) setPickupAddress(formatted);
          if (p.city) setCity(p.city);
        }
      } catch {
        setPickupAddress(`GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
      }
      setStatusMessage('Pickup updated from device GPS');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch GPS location');
    } finally {
      setLocatingGps(false);
    }
  };

  const handleSavePickupAddress = async () => {
    const lat = Number(pickupLat);
    const lng = Number(pickupLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || pickupAddress.trim().length < 3) {
      setError('Enter a valid pickup address and coordinates before saving');
      return;
    }

    setError(null);
    try {
      const saved = await saveAddress({
        label: 'other',
        customLabel: pickupAddress.split(',')[0]?.slice(0, 24) || 'Saved Pin',
        formattedAddress: pickupAddress.trim(),
        lat,
        lng,
        city: city.trim() || undefined,
      });
      setSavedAddresses((prev) => [saved, ...prev]);
      setStatusMessage('Pickup address saved');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save address');
    }
  };

  const applySavedAddress = (addr: UserAddress) => {
    if (addressTarget === 'pickup') {
      setPickupAddress(addr.formattedAddress);
      setPickupLat(String(addr.lat));
      setPickupLng(String(addr.lng));
      if (addr.city) setCity(addr.city);
    } else {
      setDropAddress(addr.formattedAddress);
      setDropLat(String(addr.lat));
      setDropLng(String(addr.lng));
    }
    setStatusMessage(`Applied ${addr.customLabel || addr.label} to ${addressTarget}`);
  };

  const handleEstimateFare = useCallback(
    async (
      silent = false,
      overrideRoute?: { distanceKm?: number; durationMin?: number }
    ) => {
      const pLat = Number(pickupLat);
      const pLng = Number(pickupLng);
      const dLat = Number(dropLat);
      const dLng = Number(dropLng);

      const parsed = fareEstimateSchema.safeParse({
        city: city.trim(),
        serviceType,
        vehicleType,
        pickup: { lat: pLat, lng: pLng, address: pickupAddress.trim() },
        drop: { lat: dLat, lng: dLng, address: dropAddress.trim() },
        distanceKm: overrideRoute?.distanceKm ?? routeDistanceKm ?? undefined,
        durationMin: overrideRoute?.durationMin ?? routeDurationMin ?? undefined,
        couponCode: couponCode.trim() ? couponCode.trim().toUpperCase() : undefined,
        helperCount: serviceType === 'truck' ? helperCount : 0,
        weightKg:
          serviceType === 'parcel'
            ? Number(weightKg) || undefined
            : serviceType === 'truck'
              ? Number(estimatedWeightKg) || undefined
              : undefined,
      });

      if (!parsed.success) {
        if (!silent) {
          setError(parsed.error.errors[0]?.message ?? 'Invalid route or estimate fields');
        }
        return;
      }

      setEstimating(true);
      if (!silent) setError(null);
      try {
        const estimate = await estimateFare(parsed.data);
        setFareEstimate(estimate);
      } catch (err) {
        if (!silent) {
          setError(err instanceof ApiClientError ? err.message : 'Could not fetch fare estimate');
        }
      } finally {
        setEstimating(false);
      }
    },
    [
      city,
      couponCode,
      dropAddress,
      dropLat,
      dropLng,
      estimatedWeightKg,
      helperCount,
      pickupAddress,
      pickupLat,
      pickupLng,
      routeDistanceKm,
      routeDurationMin,
      serviceType,
      vehicleType,
      weightKg,
    ]
  );

  const estimateFnRef = React.useRef(handleEstimateFare);
  useEffect(() => {
    estimateFnRef.current = handleEstimateFare;
  }, [handleEstimateFare]);

  useEffect(() => {
    const pLat = Number(pickupLat);
    const pLng = Number(pickupLng);
    const dLat = Number(dropLat);
    const dLng = Number(dropLng);
    if (!Number.isFinite(pLat) || !Number.isFinite(pLng) || !Number.isFinite(dLat) || !Number.isFinite(dLng)) {
      return;
    }

    const timer = setTimeout(() => {
      void (async () => {
        const route = await fetchRouteAndDistance(
          { lat: pLat, lng: pLng },
          { lat: dLat, lng: dLng }
        );
        setRouteCoordinates(route.coordinates);
        setRouteDistanceKm(route.distanceKm);
        setRouteDurationMin(route.durationMin);
        await estimateFnRef.current(true, {
          distanceKm: route.distanceKm,
          durationMin: route.durationMin,
        });
        Animated.sequence([
          Animated.timing(farePulseAnim, { toValue: 1.03, duration: 130, useNativeDriver: true }),
          Animated.spring(farePulseAnim, { toValue: 1, friction: 6, useNativeDriver: true }),
        ]).start();
      })();
    }, 350);

    return () => clearTimeout(timer);
  }, [pickupLat, pickupLng, dropLat, dropLng, serviceType, vehicleType, helperCount, couponCode, farePulseAnim]);

  const placeSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dropSuggestions, setDropSuggestions] = useState<PlaceSuggestion[]>([]);

  useEffect(() => {
    return () => {
      if (placeSearchTimerRef.current) clearTimeout(placeSearchTimerRef.current);
    };
  }, []);

  const handleMapTap = async (point: { lat: number; lng: number }) => {
    if (mapSelectionMode === 'view') return;
    const target = mapSelectionMode;
    try {
      const geo = await reverseGeocode(point.lat, point.lng);
      if (target === 'pickup') {
        setPickupLat(point.lat.toFixed(6));
        setPickupLng(point.lng.toFixed(6));
        setPickupAddress(geo.address);
        if (geo.city && geo.city !== 'India') setCity(geo.city);
        setStatusMessage(`Pickup pinned: ${geo.address}`);
      } else {
        setDropLat(point.lat.toFixed(6));
        setDropLng(point.lng.toFixed(6));
        setDropAddress(geo.address);
        setDropSuggestions([]);
        setStatusMessage(`Drop pinned: ${geo.address}`);
      }
    } catch {
      // ignore reverse geocode errors
    }
  };

  const handlePlaceSearch = (query: string) => {
    setPlaceQuery(query);
    if (placeSearchTimerRef.current) clearTimeout(placeSearchTimerRef.current);
    if (query.trim().length < 3) {
      setPlaceResults([]);
      setSearchingPlaces(false);
      return;
    }
    setSearchingPlaces(true);
    placeSearchTimerRef.current = setTimeout(() => {
      void (async () => {
        try {
          const results = await searchPlaces(query);
          setPlaceResults(Array.isArray(results) ? results : []);
        } catch {
          setPlaceResults([]);
        } finally {
          setSearchingPlaces(false);
        }
      })();
    }, 350);
  };

  const handleDropAddressChange = (text: string) => {
    setDropAddress(text);
    if (placeSearchTimerRef.current) clearTimeout(placeSearchTimerRef.current);
    if (text.trim().length < 3) {
      setDropSuggestions([]);
      return;
    }
    placeSearchTimerRef.current = setTimeout(() => {
      void (async () => {
        try {
          const results = await searchPlaces(text);
          setDropSuggestions(Array.isArray(results) ? results : []);
        } catch {
          setDropSuggestions([]);
        }
      })();
    }, 400);
  };

  const applyPlaceSuggestion = (item: PlaceSuggestion, forcedTarget?: 'pickup' | 'drop') => {
    const target = forcedTarget ?? (mapSelectionMode === 'pickup' ? 'pickup' : 'drop');
    if (target === 'pickup') {
      setPickupAddress(item.shortName);
      setPickupLat(item.lat.toFixed(6));
      setPickupLng(item.lng.toFixed(6));
      if (item.city && item.city !== 'India') setCity(item.city);
    } else {
      setDropAddress(item.shortName);
      setDropLat(item.lat.toFixed(6));
      setDropLng(item.lng.toFixed(6));
    }
    setPlaceQuery('');
    setPlaceResults([]);
    setDropSuggestions([]);
    setStatusMessage(`${target === 'pickup' ? 'Pickup' : 'Drop'} set to ${item.shortName}`);
  };

  const handleBookNow = async () => {
    setError(null);
    setStatusMessage(null);

    const pLat = Number(pickupLat);
    const pLng = Number(pickupLng);
    const dLat = Number(dropLat);
    const dLng = Number(dropLng);

    const pickupPoint = {
      lat: pLat,
      lng: pLng,
      address: pickupAddress.trim(),
      city: city.trim() || undefined,
    };
    const dropPoint = {
      lat: dLat,
      lng: dLng,
      address: dropAddress.trim(),
      city: city.trim() || undefined,
    };

    const normalizedCoupon = couponCode.trim() ? couponCode.trim().toUpperCase() : undefined;

    setBookingLoading(true);
    try {
      let createdBooking: BookingRecord;

      if (serviceType === 'parcel') {
        const parsedParcel = createParcelSchema.safeParse({
          city: city.trim(),
          vehicleType: vehicleType === 'parcel_3w' ? 'parcel_3w' : 'parcel_2w',
          pickup: pickupPoint,
          drop: dropPoint,
          paymentMethod,
          couponCode: normalizedCoupon,
          senderName: senderName.trim(),
          senderPhone: senderPhone.trim(),
          recipientName: recipientName.trim(),
          recipientPhone: recipientPhone.trim(),
          packageCategory,
          packageDescription: packageDescription.trim() || undefined,
          weightKg: Number(weightKg),
          declaredValue: Number(declaredValue) || 0,
          isFragile,
          requiresSignature,
        });

        if (!parsedParcel.success) {
          setError(parsedParcel.error.errors[0]?.message ?? 'Please fill all required parcel fields');
          return;
        }
        createdBooking = await createParcelBooking(parsedParcel.data);
      } else if (serviceType === 'truck') {
        const truckType =
          vehicleType.startsWith('truck_')
            ? (vehicleType as 'truck_tata_ace' | 'truck_8ft' | 'truck_14ft' | 'truck_17ft')
            : 'truck_tata_ace';

        const parsedTruck = bookTruckSchema.safeParse({
          city: city.trim(),
          vehicleType: truckType,
          pickup: pickupPoint,
          drop: dropPoint,
          paymentMethod,
          couponCode: normalizedCoupon,
          cargoDescription: cargoDescription.trim(),
          estimatedWeightKg: Number(estimatedWeightKg) || undefined,
          helperCount,
          pickupFloor,
          dropFloor,
          hasLiftPickup,
          hasLiftDrop,
          loadingUnloadingNotes: loadingUnloadingNotes.trim() || undefined,
        });

        if (!parsedTruck.success) {
          setError(parsedTruck.error.errors[0]?.message ?? 'Please fill all required truck cargo fields');
          return;
        }
        createdBooking = await bookTruck(parsedTruck.data);
      } else {
        const parsedRide = createBookingSchema.safeParse({
          serviceType,
          vehicleType,
          city: city.trim(),
          pickup: pickupPoint,
          drop: dropPoint,
          paymentMethod,
          couponCode: normalizedCoupon,
        });

        if (!parsedRide.success) {
          setError(parsedRide.error.errors[0]?.message ?? 'Invalid pickup/drop details');
          return;
        }
        createdBooking = await createBooking(parsedRide.data);
      }

      // Automatically trigger captain matching
      let finalBooking = createdBooking;
      let candidates: MatchedCaptainCandidate[] = [];
      try {
        const matchRes = await findCaptain({
          bookingId: createdBooking.id,
          radiusKm: 5,
          maxCandidates: 5,
        });
        if (matchRes.booking) {
          finalBooking = matchRes.booking;
        }
        candidates = matchRes.candidates;
      } catch {
        // Proceed to live tracking even if matching is async or no captain immediately assigned
      }

      onBookingCreated(finalBooking, candidates);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to create booking');
    } finally {
      setBookingLoading(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      {/* Service Selector Tabs */}
      <Text style={styles.sectionHeading}>Choose Service</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.serviceTabRow}
      >
        {SERVICE_TYPES.map((srv) => {
          const active = serviceType === srv;
          return (
            <TouchableOpacity
              key={srv}
              style={[styles.serviceTab, active && styles.serviceTabActive]}
              onPress={() => handleServiceChange(srv)}
            >
              {renderServiceIcon(srv, active)}
              <Text style={[styles.serviceTabText, active && styles.serviceTabTextActive]}>
                {SERVICE_META[srv].label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Vehicle Tier Selector (for non-truck, or truck below) */}
      {serviceType !== 'truck' ? (
        <View style={styles.vehicleChipRow}>
          {SERVICE_META[serviceType].vehicles.map((v) => {
            const active = vehicleType === v.type;
            return (
              <TouchableOpacity
                key={v.type}
                style={[styles.vehicleChip, active && styles.vehicleChipActive]}
                onPress={() => setVehicleType(v.type)}
              >
                <Text style={[styles.vehicleChipText, active && styles.vehicleChipTextActive]}>
                  {v.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}
      {statusMessage ? (
        <View style={styles.infoBanner}>
          <Text style={styles.infoText}>{statusMessage}</Text>
        </View>
      ) : null}

      {(() => {
        const lockedZone = activeZones.find((z) => z.lockExclusive);
        const currentZone =
          lockedZone ??
          activeZones.find((z) => z.city.toLowerCase() === city.trim().toLowerCase());
        if (!currentZone) return null;
        return (
          <View style={styles.infoBanner}>
            <Text style={styles.infoText}>
              {lockedZone
                ? `City Lock Active: ${lockedZone.city} (${lockedZone.serviceRadiusKm} km service circle)${
                    lockedZone.cityHeadName ? ` • Head: ${lockedZone.cityHeadName}` : ''
                  }`
                : `${currentZone.city} Service Zone: ${
                    currentZone.isActive
                      ? `Active (${currentZone.serviceRadiusKm} km radius)`
                      : 'Currently Paused'
                  }`}
            </Text>
          </View>
        );
      })()}

      {/* Sticker Ads Promo Strip */}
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
                if (ad.promoCode) {
                  setCouponCode(ad.promoCode);
                  setStatusMessage(`Promo code ${ad.promoCode} applied! Tap Estimate Fare.`);
                } else if (ad.ctaUrl) {
                  void Linking.openURL(ad.ctaUrl);
                }
              }}
              style={{
                width: 265,
                borderRadius: 16,
                padding: 13,
                backgroundColor: ad.bgColor || '#1E3A8A',
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text
                  style={{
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
                {ad.promoCode ? (
                  <Text style={{ fontSize: 10, fontWeight: '800', color: '#FDE68A' }}>
                    {ad.promoCode}
                  </Text>
                ) : null}
              </View>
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

      {/* Interactive Map + Place Search + Auto Distance & Fare */}
      <View style={styles.card}>
        <View style={styles.mapToolbar}>
          <Text style={styles.cardTitle}>Live Map Selection</Text>
          <View style={styles.targetToggle}>
            <TouchableOpacity
              style={[
                styles.targetPill,
                mapSelectionMode === 'pickup' && styles.targetPillPickupActive,
              ]}
              onPress={() => setMapSelectionMode('pickup')}
            >
              <Text
                style={[
                  styles.targetPillText,
                  mapSelectionMode === 'pickup' && styles.targetPillTextActive,
                ]}
              >
                Pin Pickup
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.targetPill,
                mapSelectionMode === 'drop' && styles.targetPillDropActive,
              ]}
              onPress={() => setMapSelectionMode('drop')}
            >
              <Text
                style={[
                  styles.targetPillText,
                  mapSelectionMode === 'drop' && styles.targetPillTextActive,
                ]}
              >
                Pin Drop
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.searchBarWrap}>
          <Search size={16} color="#64748B" />
          <TextInput
            style={styles.searchInput}
            value={placeQuery}
            onChangeText={(q) => void handlePlaceSearch(q)}
            placeholder={`Search ${mapSelectionMode === 'pickup' ? 'Pickup' : 'Drop'} place (e.g. Samastipur railway station)`}
          />
          {searchingPlaces ? <ActivityIndicator size="small" color="#2563EB" /> : null}
        </View>

        {placeResults.length > 0 ? (
          <View style={styles.searchDropdown}>
            {placeResults.map((item, idx) => (
              <TouchableOpacity
                key={`${item.lat}-${item.lng}-${idx}`}
                style={styles.searchResultItem}
                onPress={() => applyPlaceSuggestion(item)}
              >
                <MapPin size={14} color="#2563EB" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.searchResultTitle} numberOfLines={1}>
                    {item.shortName}
                  </Text>
                  <Text style={styles.searchResultSub} numberOfLines={1}>
                    {item.displayName}
                  </Text>
                </View>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}

        <EkrideMap
          pickup={
            Number.isFinite(Number(pickupLat)) && Number.isFinite(Number(pickupLng))
              ? { lat: Number(pickupLat), lng: Number(pickupLng), label: 'Pickup' }
              : null
          }
          drop={
            Number.isFinite(Number(dropLat)) && Number.isFinite(Number(dropLng))
              ? { lat: Number(dropLat), lng: Number(dropLng), label: 'Drop' }
              : null
          }
          routeCoordinates={routeCoordinates}
          selectionMode={mapSelectionMode}
          height={235}
          onMapTap={(pt) => void handleMapTap(pt)}
        />

        <Animated.View
          style={[styles.autoSummaryBar, { transform: [{ scale: farePulseAnim }] }]}
        >
          <View style={styles.autoSummaryStat}>
            <Text style={styles.autoSummaryLabel}>Distance</Text>
            <Text style={styles.autoSummaryValue}>
              {fareEstimate ? `${fareEstimate.distanceKm} km` : routeDistanceKm ? `${routeDistanceKm} km` : '--'}
            </Text>
          </View>
          <View style={styles.autoSummaryDivider} />
          <View style={styles.autoSummaryStat}>
            <Text style={styles.autoSummaryLabel}>Est. Time</Text>
            <Text style={styles.autoSummaryValue}>
              {fareEstimate ? `${fareEstimate.durationMin} min` : routeDurationMin ? `${routeDurationMin} min` : '--'}
            </Text>
          </View>
          <View style={styles.autoSummaryDivider} />
          <View style={styles.autoSummaryStat}>
            <Text style={styles.autoSummaryLabel}>Auto Fare</Text>
            <Text style={[styles.autoSummaryValue, { color: '#2563EB' }]}>
              {estimating
                ? '...'
                : fareEstimate
                  ? `${fareEstimate.currency} ${fareEstimate.totalFare}`
                  : '--'}
            </Text>
          </View>
        </Animated.View>
      </View>

      {/* Saved Addresses Picker */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Route & Saved Addresses</Text>
          <View style={styles.targetToggle}>
            <TouchableOpacity
              style={[styles.targetPill, addressTarget === 'pickup' && styles.targetPillActive]}
              onPress={() => setAddressTarget('pickup')}
            >
              <Text
                style={[
                  styles.targetPillText,
                  addressTarget === 'pickup' && styles.targetPillTextActive,
                ]}
              >
                Set Pickup
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.targetPill, addressTarget === 'drop' && styles.targetPillActive]}
              onPress={() => setAddressTarget('drop')}
            >
              <Text
                style={[
                  styles.targetPillText,
                  addressTarget === 'drop' && styles.targetPillTextActive,
                ]}
              >
                Set Drop
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {loadingAddresses ? (
          <ActivityIndicator size="small" color="#2563EB" style={{ marginVertical: 8 }} />
        ) : savedAddresses.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.savedChipRow}
          >
            {savedAddresses.map((addr) => (
              <TouchableOpacity
                key={addr.id}
                style={styles.savedAddressChip}
                onPress={() => applySavedAddress(addr)}
              >
                <Bookmark size={14} color="#2563EB" />
                <Text style={styles.savedAddressText} numberOfLines={1}>
                  {addr.customLabel || addr.label}: {addr.formattedAddress}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        ) : (
          <Text style={styles.mutedText}>No saved addresses yet. Save pickup below or pick a quick route.</Text>
        )}

        {/* Quick Route Presets */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.presetRow}
        >
          {QUICK_ROUTES.map((route) => (
            <TouchableOpacity
              key={route.label}
              style={styles.presetChip}
              onPress={() => {
                setCity(route.city);
                setPickupAddress(route.pickupAddress);
                setPickupLat(String(route.pickupLat));
                setPickupLng(String(route.pickupLng));
                setDropAddress(route.dropAddress);
                setDropLat(String(route.dropLat));
                setDropLng(String(route.dropLng));
              }}
            >
              <Text style={styles.presetText}>{route.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {/* Pickup Input */}
        <View style={styles.locationBlock}>
          <View style={styles.locationHeader}>
            <View style={styles.dotGreen} />
            <Text style={styles.inputLabel}>Pickup Location</Text>
            <View style={styles.inlineActions}>
              <TouchableOpacity
                style={styles.miniActionBtn}
                onPress={handleUseCurrentLocation}
                disabled={locatingGps}
              >
                <LocateFixed size={13} color="#2563EB" />
                <Text style={styles.miniActionText}>
                  {locatingGps ? 'Locating...' : 'Use GPS'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.miniActionBtn} onPress={handleSavePickupAddress}>
                <Bookmark size={13} color="#0F172A" />
                <Text style={styles.miniActionText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
          <TextInput
            style={styles.input}
            value={pickupAddress}
            onChangeText={setPickupAddress}
            placeholder="Pickup street / landmark"
          />
          <View style={styles.coordRow}>
            <TextInput
              style={[styles.input, styles.coordInput]}
              value={city}
              onChangeText={setCity}
              placeholder="City"
            />
            <TextInput
              style={[styles.input, styles.coordInput]}
              value={pickupLat}
              onChangeText={setPickupLat}
              placeholder="Lat"
              keyboardType="numeric"
            />
            <TextInput
              style={[styles.input, styles.coordInput]}
              value={pickupLng}
              onChangeText={setPickupLng}
              placeholder="Lng"
              keyboardType="numeric"
            />
          </View>
        </View>

        {/* Drop Input */}
        <View style={[styles.locationBlock, { marginTop: 12 }]}>
          <View style={styles.locationHeader}>
            <MapPin size={14} color="#EF4444" />
            <Text style={styles.inputLabel}>Drop Location</Text>
          </View>
          <TextInput
            style={styles.input}
            value={dropAddress}
            onChangeText={handleDropAddressChange}
            placeholder="Drop destination address (type to search)"
          />
          {dropSuggestions.length > 0 ? (
            <View style={styles.searchDropdown}>
              {dropSuggestions.map((item, idx) => (
                <TouchableOpacity
                  key={`drop-${item.lat}-${item.lng}-${idx}`}
                  style={styles.searchResultItem}
                  onPress={() => applyPlaceSuggestion(item, 'drop')}
                >
                  <MapPin size={14} color="#EF4444" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.searchResultTitle} numberOfLines={1}>
                      {item.shortName}
                    </Text>
                    <Text style={styles.searchResultSub} numberOfLines={1}>
                      {item.displayName}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
          <View style={styles.coordRow}>
            <TextInput
              style={[styles.input, styles.coordInput]}
              value={dropLat}
              onChangeText={setDropLat}
              placeholder="Drop Lat"
              keyboardType="numeric"
            />
            <TextInput
              style={[styles.input, styles.coordInput]}
              value={dropLng}
              onChangeText={setDropLng}
              placeholder="Drop Lng"
              keyboardType="numeric"
            />
          </View>
        </View>
      </View>

      {/* Dynamic Sub-Form: Parcel */}
      {serviceType === 'parcel' ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Parcel Delivery Details</Text>

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Sender Name</Text>
              <TextInput
                style={styles.input}
                value={senderName}
                onChangeText={setSenderName}
                placeholder="Sender Name"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Sender Phone</Text>
              <TextInput
                style={styles.input}
                value={senderPhone}
                onChangeText={(t) => setSenderPhone(t.replace(/[^0-9]/g, ''))}
                placeholder="9876543210"
                keyboardType="phone-pad"
                maxLength={15}
              />
            </View>
          </View>

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Recipient Name</Text>
              <TextInput
                style={styles.input}
                value={recipientName}
                onChangeText={setRecipientName}
                placeholder="Recipient Name"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Recipient Phone</Text>
              <TextInput
                style={styles.input}
                value={recipientPhone}
                onChangeText={(t) => setRecipientPhone(t.replace(/[^0-9]/g, ''))}
                placeholder="9123456780"
                keyboardType="phone-pad"
                maxLength={15}
              />
            </View>
          </View>

          <Text style={styles.fieldLabel}>Package Category</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {PARCEL_CATEGORIES.map((cat) => (
              <TouchableOpacity
                key={cat}
                style={[styles.smallChip, packageCategory === cat && styles.smallChipActive]}
                onPress={() => setPackageCategory(cat)}
              >
                <Text
                  style={[
                    styles.smallChipText,
                    packageCategory === cat && styles.smallChipTextActive,
                  ]}
                >
                  {cat}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Weight (kg, max 50)</Text>
              <TextInput
                style={styles.input}
                value={weightKg}
                onChangeText={setWeightKg}
                keyboardType="decimal-pad"
                placeholder="2.0"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Declared Value (₹)</Text>
              <TextInput
                style={styles.input}
                value={declaredValue}
                onChangeText={setDeclaredValue}
                keyboardType="numeric"
                placeholder="500"
              />
            </View>
          </View>

          <Text style={styles.fieldLabel}>Package Description (optional)</Text>
          <TextInput
            style={styles.input}
            value={packageDescription}
            onChangeText={setPackageDescription}
            placeholder="Box dimensions, handling instructions..."
          />

          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Fragile Item (Handle with Care)</Text>
            <Switch value={isFragile} onValueChange={setIsFragile} trackColor={{ true: '#2563EB' }} />
          </View>
          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Require Recipient Signature</Text>
            <Switch
              value={requiresSignature}
              onValueChange={setRequiresSignature}
              trackColor={{ true: '#2563EB' }}
            />
          </View>
        </View>
      ) : null}

      {/* Dynamic Sub-Form: Truck */}
      {serviceType === 'truck' ? (
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>Truck & Cargo Options</Text>
            {loadingTrucks ? <ActivityIndicator size="small" color="#2563EB" /> : null}
          </View>

          <Text style={styles.fieldLabel}>Select Truck Vehicle</Text>
          <View style={styles.truckList}>
            {(truckVehicles.length > 0
              ? truckVehicles
              : SERVICE_META.truck.vehicles.map((v) => ({
                  id: v.type,
                  vehicleType: v.type as TruckVehicle['vehicleType'],
                  displayName: v.label,
                  capacityKg: v.type === 'truck_tata_ace' ? 750 : v.type === 'truck_8ft' ? 1200 : 3500,
                  volumeCft: null,
                  dimensionsFt: v.type === 'truck_tata_ace' ? '7x4.5x5 ft' : '8x5x5.5 ft',
                  baseFare: 350,
                  perKmRate: 28,
                  perMinuteRate: 2,
                  helperChargePerPerson: 250,
                  maxHelpers: 4,
                  imageUrl: null,
                  description: null,
                  isActive: true,
                }))
            ).map((tv) => {
              const active = vehicleType === tv.vehicleType;
              return (
                <TouchableOpacity
                  key={tv.vehicleType}
                  style={[styles.truckCard, active && styles.truckCardActive]}
                  onPress={() => setVehicleType(tv.vehicleType)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.truckName}>{tv.displayName}</Text>
                    <Text style={styles.truckSpecs}>
                      Capacity {tv.capacityKg} kg • {tv.dimensionsFt} • Helper ₹{tv.helperChargePerPerson}/person
                    </Text>
                  </View>
                  <Text style={styles.truckBasePrice}>₹{tv.baseFare}+</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={styles.fieldLabel}>Cargo Description</Text>
          <TextInput
            style={styles.input}
            value={cargoDescription}
            onChangeText={setCargoDescription}
            placeholder="e.g., 1BHK household furniture, 8 cartons"
          />

          <Text style={styles.fieldLabel}>Estimated Weight (kg)</Text>
          <TextInput
            style={styles.input}
            value={estimatedWeightKg}
            onChangeText={setEstimatedWeightKg}
            keyboardType="numeric"
            placeholder="450"
          />

          {/* Helper Count Stepper */}
          <View style={styles.stepperRow}>
            <View>
              <Text style={styles.switchLabel}>Loading / Unloading Helpers</Text>
              <Text style={styles.mutedText}>
                Max {selectedTruckMeta?.maxHelpers ?? 4} helpers
              </Text>
            </View>
            <View style={styles.stepperControls}>
              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={() => setHelperCount((c) => Math.max(0, c - 1))}
              >
                <Minus size={16} color="#0F172A" />
              </TouchableOpacity>
              <Text style={styles.stepperValue}>{helperCount}</Text>
              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={() =>
                  setHelperCount((c) => Math.min(selectedTruckMeta?.maxHelpers ?? 4, c + 1))
                }
              >
                <Plus size={16} color="#0F172A" />
              </TouchableOpacity>
            </View>
          </View>

          {/* Floor & Lift Toggles */}
          <View style={styles.twoCol}>
            <View style={styles.floorBox}>
              <Text style={styles.fieldLabel}>Pickup Floor</Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  style={styles.stepperBtn}
                  onPress={() => setPickupFloor((f) => Math.max(0, f - 1))}
                >
                  <Minus size={14} color="#0F172A" />
                </TouchableOpacity>
                <Text style={styles.stepperValue}>{pickupFloor}</Text>
                <TouchableOpacity
                  style={styles.stepperBtn}
                  onPress={() => setPickupFloor((f) => Math.min(50, f + 1))}
                >
                  <Plus size={14} color="#0F172A" />
                </TouchableOpacity>
              </View>
            </View>
            <View style={styles.floorBox}>
              <Text style={styles.fieldLabel}>Drop Floor</Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  style={styles.stepperBtn}
                  onPress={() => setDropFloor((f) => Math.max(0, f - 1))}
                >
                  <Minus size={14} color="#0F172A" />
                </TouchableOpacity>
                <Text style={styles.stepperValue}>{dropFloor}</Text>
                <TouchableOpacity
                  style={styles.stepperBtn}
                  onPress={() => setDropFloor((f) => Math.min(50, f + 1))}
                >
                  <Plus size={14} color="#0F172A" />
                </TouchableOpacity>
              </View>
            </View>
          </View>

          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Service Lift Available at Pickup</Text>
            <Switch
              value={hasLiftPickup}
              onValueChange={setHasLiftPickup}
              trackColor={{ true: '#2563EB' }}
            />
          </View>
          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Service Lift Available at Drop</Text>
            <Switch
              value={hasLiftDrop}
              onValueChange={setHasLiftDrop}
              trackColor={{ true: '#2563EB' }}
            />
          </View>

          <Text style={styles.fieldLabel}>Loading / Unloading Notes</Text>
          <TextInput
            style={styles.input}
            value={loadingUnloadingNotes}
            onChangeText={setLoadingUnloadingNotes}
            placeholder="Gate entry timing, narrow street notes..."
          />
        </View>
      ) : null}

      {/* Live Fare Estimate Card */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Live Fare Estimate</Text>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => void handleEstimateFare()}
            disabled={estimating}
          >
            <RefreshCw size={14} color="#2563EB" />
            <Text style={styles.refreshText}>{estimating ? 'Updating...' : 'Calculate'}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.couponRow}>
          <View style={styles.couponInputWrap}>
            <Tag size={16} color="#64748B" />
            <TextInput
              style={styles.couponInput}
              value={couponCode}
              onChangeText={(t) => setCouponCode(t.toUpperCase())}
              placeholder="Coupon code (e.g., EKRIDE20)"
              autoCapitalize="characters"
            />
          </View>
          <TouchableOpacity style={styles.applyBtn} onPress={() => void handleEstimateFare()}>
            <Text style={styles.applyBtnText}>Apply</Text>
          </TouchableOpacity>
        </View>

        {estimating && !fareEstimate ? (
          <ActivityIndicator color="#2563EB" style={{ marginVertical: 14 }} />
        ) : fareEstimate ? (
          <View style={styles.fareBox}>
            <View style={styles.fareMetaRow}>
              <Text style={styles.fareMetaText}>
                Est. Distance: {fareEstimate.distanceKm.toFixed(1)} km
              </Text>
              <Text style={styles.fareMetaText}>
                Est. Duration: {fareEstimate.durationMin} mins
              </Text>
            </View>

            <View style={styles.fareLine}>
              <Text style={styles.fareLabel}>Base Fare</Text>
              <Text style={styles.fareValue}>
                {fareEstimate.currency} {fareEstimate.baseFare.toFixed(2)}
              </Text>
            </View>
            <View style={styles.fareLine}>
              <Text style={styles.fareLabel}>Distance & Time Charge</Text>
              <Text style={styles.fareValue}>
                {fareEstimate.currency}{' '}
                {(fareEstimate.distanceCharge + fareEstimate.timeCharge).toFixed(2)}
              </Text>
            </View>
            {fareEstimate.helperCharge > 0 ? (
              <View style={styles.fareLine}>
                <Text style={styles.fareLabel}>Helper Charge</Text>
                <Text style={styles.fareValue}>
                  {fareEstimate.currency} {fareEstimate.helperCharge.toFixed(2)}
                </Text>
              </View>
            ) : null}
            {fareEstimate.surgeAmount > 0 ? (
              <View style={styles.fareLine}>
                <Text style={styles.fareLabel}>
                  Surge ({fareEstimate.appliedSurgeMultiplier.toFixed(1)}x)
                </Text>
                <Text style={styles.fareValue}>
                  {fareEstimate.currency} {fareEstimate.surgeAmount.toFixed(2)}
                </Text>
              </View>
            ) : null}
            {fareEstimate.nightSurcharge > 0 ? (
              <View style={styles.fareLine}>
                <Text style={styles.fareLabel}>Night Surcharge</Text>
                <Text style={styles.fareValue}>
                  {fareEstimate.currency} {fareEstimate.nightSurcharge.toFixed(2)}
                </Text>
              </View>
            ) : null}
            <View style={styles.fareLine}>
              <Text style={styles.fareLabel}>Taxes & Booking Fee</Text>
              <Text style={styles.fareValue}>
                {fareEstimate.currency}{' '}
                {(fareEstimate.taxAmount + fareEstimate.bookingFee).toFixed(2)}
              </Text>
            </View>
            {fareEstimate.discountAmount > 0 ? (
              <View style={styles.fareLine}>
                <Text style={[styles.fareLabel, { color: '#059669' }]}>Coupon Discount</Text>
                <Text style={[styles.fareValue, { color: '#059669' }]}>
                  -{fareEstimate.currency} {fareEstimate.discountAmount.toFixed(2)}
                </Text>
              </View>
            ) : null}

            <View style={styles.fareTotalRow}>
              <Text style={styles.fareTotalLabel}>Total Estimated Fare</Text>
              <Text style={styles.fareTotalValue}>
                {fareEstimate.currency} {fareEstimate.totalFare.toFixed(2)}
              </Text>
            </View>
          </View>
        ) : (
          <Text style={styles.mutedText}>Tap Calculate to preview live fare estimate.</Text>
        )}

        {/* Payment Method */}
        <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Payment Method</Text>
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
                style={[styles.smallChipText, paymentMethod === pm && styles.smallChipTextActive]}
              >
                {pm.toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <TouchableOpacity
          style={[styles.bookButton, bookingLoading && styles.disabledButton]}
          onPress={handleBookNow}
          disabled={bookingLoading}
        >
          {bookingLoading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.bookButtonText}>
              Book {SERVICE_META[serviceType].label} & Find Captain
            </Text>
          )}
        </TouchableOpacity>
      </View>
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
  sectionHeading: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 10,
  },
  serviceTabRow: {
    gap: 10,
    paddingBottom: 10,
  },
  serviceTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  serviceTabActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  serviceTabText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
  },
  serviceTabTextActive: {
    color: '#FFFFFF',
  },
  vehicleChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  vehicleChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
  },
  vehicleChipActive: {
    backgroundColor: '#2563EB',
  },
  vehicleChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  vehicleChipTextActive: {
    color: '#FFFFFF',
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
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  targetToggle: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    padding: 2,
  },
  targetPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  targetPillActive: {
    backgroundColor: '#FFFFFF',
  },
  targetPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  targetPillTextActive: {
    color: '#2563EB',
  },
  savedChipRow: {
    gap: 8,
    paddingVertical: 6,
  },
  savedAddressChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 230,
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  savedAddressText: {
    fontSize: 12,
    color: '#1E40AF',
    fontWeight: '600',
  },
  presetRow: {
    gap: 8,
    paddingVertical: 8,
  },
  presetChip: {
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  presetText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  locationBlock: {
    gap: 8,
  },
  locationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dotGreen: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#10B981',
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    flex: 1,
  },
  inlineActions: {
    flexDirection: 'row',
    gap: 8,
  },
  miniActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  miniActionText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#0F172A',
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
  coordRow: {
    flexDirection: 'row',
    gap: 8,
  },
  coordInput: {
    flex: 1,
    fontSize: 13,
  },
  twoCol: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginBottom: 6,
    marginTop: 4,
  },
  chipRow: {
    gap: 8,
    paddingVertical: 6,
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
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    marginTop: 4,
  },
  switchLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1E293B',
  },
  truckList: {
    gap: 8,
    marginBottom: 10,
  },
  truckCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  truckCardActive: {
    borderColor: '#2563EB',
    backgroundColor: '#EFF6FF',
  },
  truckName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  truckSpecs: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  truckBasePrice: {
    fontSize: 15,
    fontWeight: '800',
    color: '#2563EB',
    marginLeft: 8,
  },
  stepperRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 10,
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stepperBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValue: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    minWidth: 20,
    textAlign: 'center',
  },
  floorBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  refreshText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#2563EB',
  },
  couponRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  couponInputWrap: {
    flex: 1,
    height: 44,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    backgroundColor: '#F8FAFC',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  couponInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
  },
  applyBtn: {
    paddingHorizontal: 16,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  fareBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  fareMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  fareMetaText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  fareLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginVertical: 3,
  },
  fareLabel: {
    fontSize: 13,
    color: '#64748B',
  },
  fareValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
  },
  fareTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#CBD5E1',
  },
  fareTotalLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  fareTotalValue: {
    fontSize: 17,
    fontWeight: '800',
    color: '#2563EB',
  },
  bookButton: {
    marginTop: 14,
    height: 52,
    borderRadius: 14,
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledButton: {
    opacity: 0.65,
  },
  bookButtonText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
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
  mapToolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  targetPillPickupActive: {
    backgroundColor: '#16A34A',
  },
  targetPillDropActive: {
    backgroundColor: '#DC2626',
  },
  searchBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: '#F8FAFC',
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 13,
    color: '#0F172A',
  },
  searchDropdown: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
    overflow: 'hidden',
  },
  searchResultItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  searchResultTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  searchResultSub: {
    fontSize: 11,
    color: '#64748B',
  },
  autoSummaryBar: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  autoSummaryStat: {
    flex: 1,
    alignItems: 'center',
  },
  autoSummaryDivider: {
    width: 1,
    height: 26,
    backgroundColor: '#CBD5E1',
  },
  autoSummaryLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  autoSummaryValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 2,
  },
});
