import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { ToastProvider } from "@/contexts/toast-context";
import { WSProvider } from "@/components/providers/ws-provider";
import { AuthProvider } from "@/components/providers/auth-provider";
import { config } from "@/lib/config";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: config.appName,
    template: `%s · ${config.appShortName}`,
  },
  description: config.appDescription,
  applicationName: config.appName,
  authors: [{ name: "OpenClaw" }],
  keywords: [
    "agency",
    "marketing",
    "operations",
    "AI",
    "openclaw",
    "dashboard",
    "google ads",
    "meta ads",
    "seo",
  ],
  robots: {
    index: false, // admin dashboard — never index
    follow: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8fafc" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0f1c" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-background font-sans text-foreground">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <AuthProvider>
            <WSProvider>
              <ToastProvider>
                {children}
              </ToastProvider>
            </WSProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
