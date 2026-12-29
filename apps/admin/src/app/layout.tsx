import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ekride Operations Control | Admin Dashboard',
  description:
    'Real-time dispatch, captain KYC review, dynamic city pricing, payments, and support operations for Ekride.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
