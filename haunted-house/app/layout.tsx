import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { tokensToCss } from '../design/tokens-css';
import './globals.css';

// Self-hosted fonts (SIL OFL, licence texts in app/fonts/); no third-party requests at runtime.
const heading = localFont({
  src: './fonts/creepster-latin-400-normal.woff2',
  weight: '400',
  style: 'normal',
  display: 'swap',
  variable: '--font-heading',
  fallback: ['Georgia', 'Times New Roman', 'serif'],
});

const body = localFont({
  src: './fonts/inter-latin-wght-normal.woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  variable: '--font-body',
  fallback: ['system-ui', 'Helvetica', 'Arial', 'sans-serif'],
});

export const metadata = {
  title: 'The Haunted Cluster',
  description: 'Hear the health of your system.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${heading.variable} ${body.variable}`}>
      <head>
        <style dangerouslySetInnerHTML={{ __html: tokensToCss() }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
