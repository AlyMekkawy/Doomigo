import type { ReactNode } from "react";
import { ConsumerFrame } from "./ConsumerFrame";

export default function ConsumerLayout({ children }: { children: ReactNode }) {
  return <ConsumerFrame>{children}</ConsumerFrame>;
}
