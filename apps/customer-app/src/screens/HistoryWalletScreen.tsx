import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Clock,
  HelpCircle,
  RefreshCw,
  Send,
  Wallet,
} from 'lucide-react-native';
import {
  createTicketSchema,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  type BookingRecord,
  type SupportTicketRecord,
  type TicketCategory,
  type TicketPriority,
  type WalletRecord,
  type WalletTransactionRecord,
} from '@ekride/shared';
import {
  ApiClientError,
  createSupportTicket,
  getBookingHistory,
  getWalletBalance,
} from '../services/api';

interface HistoryWalletScreenProps {
  onSelectBooking: (booking: BookingRecord) => void;
}

type HistoryFilter = 'all' | 'active' | 'completed' | 'cancelled';

export function HistoryWalletScreen({ onSelectBooking }: HistoryWalletScreenProps) {
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [wallet, setWallet] = useState<WalletRecord | null>(null);
  const [transactions, setTransactions] = useState<WalletTransactionRecord[]>([]);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Support ticket state
  const [category, setCategory] = useState<TicketCategory>('fare_dispute');
  const [priority, setPriority] = useState<TicketPriority>('medium');
  const [ticketBookingId, setTicketBookingId] = useState<string>('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [createdTicket, setCreatedTicket] = useState<SupportTicketRecord | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [historyRes, walletRes] = await Promise.all([
        getBookingHistory({ page: 1, limit: 25 }),
        getWalletBalance(),
      ]);
      setBookings(historyRes.items);
      setWallet(walletRes.wallet);
      setTransactions(walletRes.transactions);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load history & wallet');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredBookings = useMemo(() => {
    if (filter === 'all') return bookings;
    if (filter === 'completed') return bookings.filter((b) => b.status === 'completed');
    if (filter === 'cancelled') return bookings.filter((b) => b.status === 'cancelled');
    return bookings.filter((b) => b.status !== 'completed' && b.status !== 'cancelled');
  }, [bookings, filter]);

  const handleSubmitTicket = async () => {
    setError(null);
    const parsed = createTicketSchema.safeParse({
      bookingId: ticketBookingId || undefined,
      category,
      priority,
      subject: subject.trim(),
      description: description.trim(),
    });

    if (!parsed.success) {
      setError(parsed.error.errors[0]?.message ?? 'Please fill subject and description');
      return;
    }

    setSubmittingTicket(true);
    try {
      const ticket = await createSupportTicket(parsed.data);
      setCreatedTicket(ticket);
      setSubject('');
      setDescription('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create support ticket');
    } finally {
      setSubmittingTicket(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      <View style={styles.headerRow}>
        <Text style={styles.pageTitle}>Wallet, Trips & Support</Text>
        <TouchableOpacity style={styles.refreshBtn} onPress={() => void loadData()}>
          <RefreshCw size={15} color="#2563EB" />
          <Text style={styles.refreshText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {/* Wallet Card */}
      <View style={styles.walletCard}>
        <View style={styles.walletTop}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Wallet size={20} color="#10B981" />
            <Text style={styles.walletLabel}>Ekride Wallet</Text>
          </View>
          {wallet?.isFrozen ? <Text style={styles.frozenBadge}>FROZEN</Text> : null}
        </View>
        <Text style={styles.walletBalance}>
          {wallet?.currency ?? 'INR'} {(wallet?.balance ?? 0).toFixed(2)}
        </Text>
        <Text style={styles.walletSub}>
          Locked Balance: {wallet?.currency ?? 'INR'} {(wallet?.lockedBalance ?? 0).toFixed(2)}
        </Text>

        {transactions.length > 0 ? (
          <View style={styles.txList}>
            {transactions.slice(0, 3).map((tx) => (
              <View key={tx.id} style={styles.txRow}>
                <Text style={styles.txDesc} numberOfLines={1}>
                  {tx.description || tx.category.replace(/_/g, ' ')}
                </Text>
                <Text
                  style={[
                    styles.txAmt,
                    tx.txType === 'credit' ? { color: '#34D399' } : { color: '#F87171' },
                  ]}
                >
                  {tx.txType === 'credit' ? '+' : '-'}
                  {tx.amount.toFixed(2)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {/* Booking History */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Clock size={18} color="#0F172A" />
            <Text style={styles.cardTitle}>Booking History</Text>
          </View>
        </View>

        <View style={styles.filterRow}>
          {(['all', 'active', 'completed', 'cancelled'] as const).map((f) => (
            <TouchableOpacity
              key={f}
              style={[styles.filterPill, filter === f && styles.filterPillActive]}
              onPress={() => setFilter(f)}
            >
              <Text style={[styles.filterText, filter === f && styles.filterTextActive]}>
                {f.toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {loading ? (
          <ActivityIndicator color="#2563EB" style={{ marginVertical: 20 }} />
        ) : filteredBookings.length === 0 ? (
          <Text style={styles.mutedText}>No bookings found for this filter.</Text>
        ) : (
          <View style={styles.bookingList}>
            {filteredBookings.map((b) => (
              <TouchableOpacity
                key={b.id}
                style={styles.bookingItem}
                onPress={() => onSelectBooking(b)}
              >
                <View style={styles.bookingItemTop}>
                  <Text style={styles.bookingCode}>
                    #{b.bookingCode} • {b.serviceType.toUpperCase()}
                  </Text>
                  <Text style={styles.bookingPrice}>
                    {b.currency} {(b.finalFare ?? b.estimatedFare).toFixed(2)}
                  </Text>
                </View>
                <Text style={styles.bookingAddr} numberOfLines={1}>
                  From: {b.pickupAddress}
                </Text>
                <Text style={styles.bookingAddr} numberOfLines={1}>
                  To: {b.dropAddress}
                </Text>
                <View style={styles.bookingFooter}>
                  <Text style={styles.statusText}>{b.status.replace(/_/g, ' ').toUpperCase()}</Text>
                  <Text style={styles.openTrackText}>Open Tracking →</Text>
                </View>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>

      {/* Support Ticket Creation */}
      <View style={styles.card}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <HelpCircle size={18} color="#2563EB" />
          <Text style={styles.cardTitle}>Create Support Ticket</Text>
        </View>

        {createdTicket ? (
          <View style={styles.ticketSuccessBox}>
            <Text style={styles.ticketSuccessTitle}>
              Ticket Created: #{createdTicket.ticketCode}
            </Text>
            <Text style={styles.ticketSuccessSub}>
              Status: {createdTicket.status.toUpperCase()} • Priority:{' '}
              {createdTicket.priority.toUpperCase()}
            </Text>
          </View>
        ) : null}

        <Text style={styles.fieldLabel}>Category</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {TICKET_CATEGORIES.map((cat) => (
            <TouchableOpacity
              key={cat}
              style={[styles.smallChip, category === cat && styles.smallChipActive]}
              onPress={() => setCategory(cat)}
            >
              <Text style={[styles.smallChipText, category === cat && styles.smallChipTextActive]}>
                {cat.replace(/_/g, ' ')}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <Text style={styles.fieldLabel}>Priority</Text>
        <View style={styles.priorityRow}>
          {TICKET_PRIORITIES.map((p) => (
            <TouchableOpacity
              key={p}
              style={[styles.smallChip, priority === p && styles.smallChipActive]}
              onPress={() => setPriority(p)}
            >
              <Text style={[styles.smallChipText, priority === p && styles.smallChipTextActive]}>
                {p.toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {bookings.length > 0 ? (
          <>
            <Text style={styles.fieldLabel}>Link Booking (optional)</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              <TouchableOpacity
                style={[styles.smallChip, ticketBookingId === '' && styles.smallChipActive]}
                onPress={() => setTicketBookingId('')}
              >
                <Text
                  style={[
                    styles.smallChipText,
                    ticketBookingId === '' && styles.smallChipTextActive,
                  ]}
                >
                  None
                </Text>
              </TouchableOpacity>
              {bookings.slice(0, 6).map((b) => (
                <TouchableOpacity
                  key={b.id}
                  style={[styles.smallChip, ticketBookingId === b.id && styles.smallChipActive]}
                  onPress={() => setTicketBookingId(b.id)}
                >
                  <Text
                    style={[
                      styles.smallChipText,
                      ticketBookingId === b.id && styles.smallChipTextActive,
                    ]}
                  >
                    #{b.bookingCode}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </>
        ) : null}

        <Text style={styles.fieldLabel}>Subject</Text>
        <TextInput
          style={styles.input}
          value={subject}
          onChangeText={setSubject}
          placeholder="Brief summary of the issue"
        />

        <Text style={styles.fieldLabel}>Description</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          value={description}
          onChangeText={setDescription}
          placeholder="Describe what happened (min 10 characters)..."
          multiline
          numberOfLines={4}
        />

        <TouchableOpacity
          style={styles.primaryButton}
          onPress={handleSubmitTicket}
          disabled={submittingTicket}
        >
          {submittingTicket ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Send size={16} color="#FFFFFF" />
              <Text style={styles.primaryButtonText}>Submit Support Ticket</Text>
            </>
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
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  pageTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  refreshText: {
    color: '#2563EB',
    fontWeight: '600',
    fontSize: 13,
  },
  walletCard: {
    backgroundColor: '#0F172A',
    borderRadius: 18,
    padding: 18,
    marginBottom: 14,
  },
  walletTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  walletLabel: {
    color: '#E2E8F0',
    fontWeight: '600',
    fontSize: 14,
  },
  frozenBadge: {
    backgroundColor: '#EF4444',
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  walletBalance: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '800',
    marginTop: 8,
  },
  walletSub: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 4,
  },
  txList: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
    gap: 6,
  },
  txRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  txDesc: {
    color: '#CBD5E1',
    fontSize: 12,
    flex: 1,
    marginRight: 8,
    textTransform: 'capitalize',
  },
  txAmt: {
    fontSize: 12,
    fontWeight: '700',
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
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  filterRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 12,
  },
  filterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
  },
  filterPillActive: {
    backgroundColor: '#0F172A',
  },
  filterText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  filterTextActive: {
    color: '#FFFFFF',
  },
  bookingList: {
    gap: 10,
  },
  bookingItem: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  bookingItemTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  bookingCode: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  bookingPrice: {
    fontSize: 14,
    fontWeight: '800',
    color: '#2563EB',
  },
  bookingAddr: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  bookingFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  statusText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#334155',
  },
  openTrackText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2563EB',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginTop: 8,
    marginBottom: 6,
  },
  chipRow: {
    gap: 8,
    paddingBottom: 4,
  },
  priorityRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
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
    backgroundColor: '#2563EB',
    borderColor: '#2563EB',
  },
  smallChipText: {
    fontSize: 11,
    fontWeight: '600',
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
  textArea: {
    height: 92,
    paddingTop: 10,
    textAlignVertical: 'top',
    marginBottom: 12,
  },
  primaryButton: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  ticketSuccessBox: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  ticketSuccessTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#065F46',
  },
  ticketSuccessSub: {
    fontSize: 12,
    color: '#047857',
    marginTop: 2,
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
});
