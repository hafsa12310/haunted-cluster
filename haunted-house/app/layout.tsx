import type { ReactNode } from 'react';

export const metadata = {
  title: 'The Haunted Cluster',
  description: 'Hear the health of your system.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
