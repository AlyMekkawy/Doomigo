import type { ReactNode } from "react";
import { ConsumerFrame } from "../(consumer)/ConsumerFrame";

/** The home page (C-01) has its own layout so its big header is fixed by the layout, not read from the URL. */
export default function HomeLayout({ children }: { children: ReactNode }) {
  return <ConsumerFrame home>{children}</ConsumerFrame>;
}
