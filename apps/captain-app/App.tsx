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
import { DollarSign, FileCheck, LogOut, Navigation } from 'lucide-react-native';
import type { AuthSessionResponse, AuthUser, BookingRecord } from '@ekride/shared';
import { logout, setOnUnauthorizedHandler } from './src/services/api';
import * as storage from './src/services/storage';
import { AuthKycScreen } from './src/screens/AuthKycScreen';
import { EarningsRequestsScreen } from './src/screens/EarningsRequestsScreen';
import { ActiveTripScreen } from './src/screens/ActiveTripScreen';

type CaptainTab = 'kyc' | 'dashboard' | 'trip';

export default function App() {
  const [bootstrapping, setBootstrapping] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<CaptainTab>('dashboard');
  const [activeBooking, setActiveBooking] = useState<BookingRecord | null>(null);

  useEffect(() => {
    setOnUnauthorizedHandler(() => {
      setUser(null);
      setActiveBooking(null);
      setActiveTab('kyc');
    });

    (async () => {
      try {
        const [token, savedUser] = await Promise.all([
          storage.getAccessToken(),
          storage.getUser(),
        ]);
        if (token && savedUser) {
          setUser(savedUser);
          setActiveTab('dashboard');
        }
      } finally {
        setBootstrapping(false);
      }
    })();

    return () => setOnUnauthorizedHandler(null);
  }, []);

  const handleAuthenticated = (session: AuthSessionResponse) => {
    setUser(session.user);
    setActiveTab(session.isNewUser ? 'kyc' : 'dashboard');
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    setActiveBooking(null);
    setActiveTab('kyc');
  };

  const handleAcceptedTrip = (booking: BookingRecord) => {
    setActiveBooking(booking);
    setActiveTab('trip');
  };

  if (bootstrapping) {
    return (
      <SafeAreaView style={styles.bootContainer}>
        <StatusBar style="dark" />
        <ActivityIndicator size="large" color="#059669" />
      </SafeAreaView>
    );
  }

  if (!user) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="dark" />
        <AuthKycScreen
          currentUser={null}
          onAuthenticated={handleAuthenticated}
          onProceedToDashboard={() => setActiveTab('dashboard')}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      {/* Top Header */}
      <View style={styles.appHeader}>
        <View>
          <Text style={styles.appTitle}>Ekride Captain</Text>
          <Text style={styles.appSub}>
            {user.fullName || `${user.countryCode} ${user.phone}`}
          </Text>
        </View>
        <TouchableOpacity style={styles.logoutBtn} onPress={() => void handleLogout()}>
          <LogOut size={16} color="#ECFDF5" />
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>
      </View>

      {/* Main Content */}
      <View style={styles.content}>
        {activeTab === 'kyc' ? (
          <AuthKycScreen
            currentUser={user}
            onAuthenticated={handleAuthenticated}
            onProceedToDashboard={() => setActiveTab('dashboard')}
          />
        ) : activeTab === 'trip' ? (
          <ActiveTripScreen
            booking={activeBooking}
            onBookingUpdated={setActiveBooking}
            onBackToDashboard={() => setActiveTab('dashboard')}
          />
        ) : (
          <EarningsRequestsScreen
            onAcceptedTrip={handleAcceptedTrip}
            onOpenKyc={() => setActiveTab('kyc')}
          />
        )}
      </View>

      {/* Bottom Navigation */}
      <View style={styles.tabBar}>
        <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('dashboard')}>
          <DollarSign size={20} color={activeTab === 'dashboard' ? '#059669' : '#64748B'} />
          <Text style={[styles.tabLabel, activeTab === 'dashboard' && styles.tabLabelActive]}>
            Duty & Earnings
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('trip')}>
          <Navigation size={20} color={activeTab === 'trip' ? '#059669' : '#64748B'} />
          <Text style={[styles.tabLabel, activeTab === 'trip' && styles.tabLabelActive]}>
            Active Trip
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('kyc')}>
          <FileCheck size={20} color={activeTab === 'kyc' ? '#059669' : '#64748B'} />
          <Text style={[styles.tabLabel, activeTab === 'kyc' && styles.tabLabelActive]}>
            KYC Docs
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
    backgroundColor: '#064E3B',
    paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight ?? 0 : 0,
  },
  appHeader: {
    backgroundColor: '#064E3B',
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
    color: '#A7F3D0',
    marginTop: 1,
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#065F46',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  logoutText: {
    color: '#ECFDF5',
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
    color: '#059669',
    fontWeight: '700',
  },
});
