import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Apex Data",
  description: "Compare Formula 1 lap telemetry, timing deltas, driver inputs and corner performance.",
  icons: {
    icon: "/apex/assets/f1apex-icon-64.png",
    shortcut: "/apex/assets/f1apex-icon-64.png",
    apple: "/apex/assets/f1apex-icon-64.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
