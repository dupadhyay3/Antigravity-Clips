import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'AI Game Highlight Cutter - Auto YouTube Gaming Clips Merger',
  description: 'Paste a YouTube gaming video link, automatically identify exciting highlight clips using Google Gemini AI, customize clips, and merge them instantly.',
  keywords: ['youtube highlighter', 'video clip maker', 'gaming clips', 'ai video editor', 'gemini api', 'ffmpeg'],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" />
      </head>
      <body>
        {children}
      </body>
    </html>
  );
}
