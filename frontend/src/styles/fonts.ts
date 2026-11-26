import { Instrument_Sans, JetBrains_Mono } from "next/font/google";

/** UI + headings. Exposes --font-instrument-sans, consumed by tokens.css. */
export const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-instrument-sans",
  display: "swap",
});

/** Codes only: booking refs, flight numbers, IATA codes, IDs. */
export const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

/** Put on <html className={fontVariables}>. */
export const fontVariables = `${instrumentSans.variable} ${jetbrainsMono.variable}`;
