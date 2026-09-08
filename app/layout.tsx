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
  title: 'Kitten TTS Nano Demo',
  description: 'Local text-to-speech in your browser. Choose a voice, press play, and make your words heard.',
  openGraph: {
    title: 'Kitten TTS Nano Demo',
    description: 'Local text-to-speech in your browser.',
    images: [{url:'https://kitten-voice-lab.madhanxdev.chatgpt.site/og.png',width:1730,height:909,alt:'Kitten TTS Nano Demo'}],
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Kitten TTS Nano Demo',
    description: 'Local text-to-speech in your browser.',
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
