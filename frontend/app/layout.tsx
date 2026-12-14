import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TeamOS · A little more together",
  description: "A shared home for your team, projects, and everyday progress.",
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
