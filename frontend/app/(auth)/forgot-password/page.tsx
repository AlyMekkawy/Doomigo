import type { Metadata } from "next";
import { ForgotPasswordForm } from "./ForgotPasswordForm";

export const metadata: Metadata = { title: "Reset your password | Doomigo" };

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
