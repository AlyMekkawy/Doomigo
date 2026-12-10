import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@/src/styles/tokens.css";
import "./globals.css";
import { fontVariables } from "@/src/styles/fonts";
import { ToastProvider } from "@/src/components/ui/Toast";

export const metadata: Metadata = {
  title: "Doomigo",
  description: "Doomigo travel planning and booking",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={fontVariables}>
      <body className="dg-root">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
