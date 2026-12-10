import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Earth / Hex — Living Planet Explorer",
  description:
    "An interactive H3 hex-tiled Earth with precise latitude and longitude navigation.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
