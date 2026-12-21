import type { Metadata } from "next";
import "./globals.css";
import { ThemeToggle } from "@/components/theme-toggle";
import { AuthProvider } from "@/lib/auth";
export const metadata: Metadata = {
  title: "ClinOps Autopilot · Every participant, connected",
  description:
    "Your organisation. Your care team. One secure place to report how you feel.",
  icons: { icon: "/clinops-mark.svg" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <ThemeToggle />
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
