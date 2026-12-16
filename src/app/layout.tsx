import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "RavBro — AI Code Editor",
  description: "Local-first AI-powered code editor",
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
