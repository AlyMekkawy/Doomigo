import type { ReactNode } from "react";
import { AuthShell } from "@/src/components/shells";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <AuthShell>{children}</AuthShell>;
}
