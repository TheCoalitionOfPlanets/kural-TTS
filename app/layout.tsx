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

export const metadata: Metadata = {
  metadataBase: new URL('https://kitten-voice-lab.madhanxdev.chatgpt.site'),
  title: 'Kitten Voice Lab — Hear the difference. Measure the progress.',
  description: 'Compare original KittenTTS and an enhanced speech pipeline in your browser. Measure latency and listen blind for naturalness.',
  openGraph: {
    title: 'Kitten Voice Lab',
    description: 'Hear the difference. Measure the progress. Test faster speech and naturalness with on-device KittenTTS.',
    images: [{url:'https://kitten-voice-lab.madhanxdev.chatgpt.site/og.png',width:1731,height:909,alt:'Kitten Voice Lab — Hear the difference. Measure the progress.'}],
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Kitten Voice Lab',
    description: 'Hear the difference. Measure the progress. Compare on-device speech pipelines.',
    images: ['https://kitten-voice-lab.madhanxdev.chatgpt.site/og.png'],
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
