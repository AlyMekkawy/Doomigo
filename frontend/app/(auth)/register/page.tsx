import type { Metadata } from "next";
import { RegisterForm } from "./RegisterForm";

export const metadata: Metadata = { title: "Create an account | Doomigo" };

export default function RegisterPage() {
  return <RegisterForm />;
}
