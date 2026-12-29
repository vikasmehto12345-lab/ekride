import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  SafeAreaView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Clock, Home, LogOut, Navigation } from 'lucide-react-native';
import type {
  AuthSessionResponse,
  AuthUser,
  BookingRecord,
  MatchedCaptainCandidate,
} from '@ekride/shared';
import { logout, setOnUnauthorizedHandler } from './src/services/api';
import * as storage from './src/services/storage';
import { AuthScreen } from './src/screens/AuthScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LiveTrackingScreen } from './src/screens/LiveTrackingScreen';
import { HistoryWalletScreen } from './src/screens/HistoryWalletScreen';
import { ErrorBoundary } from './src/components/ErrorBoundary';

type TabRoute = 'home' | 'tracking' | 'history';

export default function App() {
  const [bootstrapping, setBootstrapping] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<TabRoute>('home');
  const [activeBooking, setActiveBooking] = useState<BookingRecord | null>(null);
  const [matchedCandidates, setMatchedCandidates] = useState<MatchedCaptainCandidate[]>([]);

  useEffect(() => {
    setOnUnauthorizedHandler(() => {
      setUser(null);
      setActiveBooking(null);
      setActiveTab('home');
    });

    (async () => {
      try {
        const [token, savedUser] = await Promise.all([
          storage.getAccessToken(),
          storage.getUser(),
        ]);
        if (token && savedUser) {
          setUser(savedUser);
        }
      } finally {
        setBootstrapping(false);
      }
    })();

    return () => setOnUnauthorizedHandler(null);
  }, []);

  const handleAuthenticated = (session: AuthSessionResponse) => {
    setUser(session.user);
    setActiveTab('home');
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    setActiveBooking(null);
    setMatchedCandidates([]);
  };

  const handleBookingCreated = (
    booking: BookingRecord,
    candidates: MatchedCaptainCandidate[]
  ) => {
    setActiveBooking(booking);
    setMatchedCandidates(candidates);
    setActiveTab('tracking');
  };

  const handleSelectBookingFromHistory = (booking: BookingRecord) => {
    setActiveBooking(booking);
    setMatchedCandidates([]);
    setActiveTab('tracking');
  };

  if (bootstrapping) {
    return (
      <SafeAreaView style={styles.bootContainer}>
        <StatusBar style="dark" />
        <ActivityIndicator size="large" color="#2563EB" />
      </SafeAreaView>
    );
  }

  if (!user) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="dark" />
        <AuthScreen onAuthenticated={handleAuthenticated} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      {/* Top App Header */}
      <View style={styles.appHeader}>
        <View>
          <Text style={styles.appTitle}>Ekride</Text>
          <Text style={styles.appSub}>
            {user.fullName || `${user.countryCode} ${user.phone}`}
          </Text>
        </View>
        <TouchableOpacity style={styles.logoutBtn} onPress={() => void handleLogout()}>
          <LogOut size={16} color="#E2E8F0" />
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>
      </View>

      {/* Main Content */}
      <View style={styles.content}>
        <ErrorBoundary>
          {activeTab === 'home' ? (
            <HomeScreen
              userPhone={user.phone}
              userName={user.fullName}
              onBookingCreated={handleBookingCreated}
            />
          ) : activeTab === 'tracking' ? (
            <LiveTrackingScreen
              booking={activeBooking}
              initialCandidates={matchedCandidates}
              onBookingUpdated={setActiveBooking}
              onGoHome={() => setActiveTab('home')}
            />
          ) : (
            <HistoryWalletScreen onSelectBooking={handleSelectBookingFromHistory} />
          )}
        </ErrorBoundary>
      </View>

      {/* Bottom Tab Bar */}
      <View style={styles.tabBar}>
        <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('home')}>
          <Home size={20} color={activeTab === 'home' ? '#2563EB' : '#64748B'} />
          <Text style={[styles.tabLabel, activeTab === 'home' && styles.tabLabelActive]}>
            Book
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('tracking')}>
          <Navigation size={20} color={activeTab === 'tracking' ? '#2563EB' : '#64748B'} />
          <Text style={[styles.tabLabel, activeTab === 'tracking' && styles.tabLabelActive]}>
            Live Trip
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('history')}>
          <Clock size={20} color={activeTab === 'history' ? '#2563EB' : '#64748B'} />
          <Text style={[styles.tabLabel, activeTab === 'history' && styles.tabLabelActive]}>
            History & Wallet
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  bootContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
  },
  safeArea: {
    flex: 1,
    backgroundColor: '#0F172A',
    paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight ?? 0 : 0,
  },
  appHeader: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 18,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  appTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  appSub: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 1,
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1E293B',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  logoutText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
  },
  content: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingVertical: 10,
    paddingBottom: 12,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  tabLabelActive: {
    color: '#2563EB',
    fontWeight: '700',
  },
});
