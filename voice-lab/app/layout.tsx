import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

const siteUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : 'https://kitten-voice-lab.madhanxdev.chatgpt.site';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: 'Kural TTS',
  description: 'Give your words a voice with Kural TTS. Create and download speech directly in your browser.',
  openGraph: {
    title: 'Kural TTS',
    description: 'Give your words a voice.',
    images: [{url:'/og.png',width:1730,height:909,alt:'Kural TTS'}],
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Kural TTS',
    description: 'Give your words a voice.',
    images: ['/og.png'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
