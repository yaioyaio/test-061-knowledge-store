import type { Metadata } from 'next';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../src/astryx-themes';
import { GlobalShell } from '../src/components/GlobalShell';
import './globals.css';

export const metadata: Metadata = {
  title: '지식 스튜디오',
  description: '지식 자산화 제품',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko">
      <body>
        <Theme theme={themes[defaultThemeSlug]}><GlobalShell>{children}</GlobalShell></Theme>
      </body>
    </html>
  );
}
