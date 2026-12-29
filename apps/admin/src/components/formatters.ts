import type {
  BookingStatus,
  KycStatus,
  PaymentStatus,
  ServiceType,
  TicketPriority,
  TicketStatus,
} from '@ekride/shared';

export function formatInr(amount: number | null | undefined): string {
  const safe = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function bookingStatusBadge(status: BookingStatus): string {
  switch (status) {
    case 'searching':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'assigned':
    case 'arriving':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'picked_up':
    case 'in_transit':
      return 'bg-cyan-50 text-cyan-800 border-cyan-200';
    case 'completed':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'cancelled':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function kycStatusBadge(status: KycStatus): string {
  switch (status) {
    case 'approved':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'pending':
    case 'under_review':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'rejected':
    case 'suspended':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function paymentStatusBadge(status: PaymentStatus): string {
  switch (status) {
    case 'paid':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'pending':
    case 'authorized':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'partially_refunded':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'refunded':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    case 'failed':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function ticketStatusBadge(status: TicketStatus): string {
  switch (status) {
    case 'open':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    case 'in_progress':
    case 'waiting_user':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'resolved':
    case 'closed':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function ticketPriorityBadge(priority: TicketPriority): string {
  switch (priority) {
    case 'urgent':
      return 'bg-rose-100 text-rose-900 border-rose-300';
    case 'high':
      return 'bg-amber-100 text-amber-900 border-amber-300';
    case 'medium':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'low':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function formatServiceLabel(service: ServiceType): string {
  switch (service) {
    case 'bike':
      return 'Bike Taxi';
    case 'auto':
      return 'Auto';
    case 'cab':
      return 'Cab';
    case 'parcel':
      return 'Parcel';
    case 'truck':
      return 'Mini-Truck';
    default:
      return service;
  }
}
