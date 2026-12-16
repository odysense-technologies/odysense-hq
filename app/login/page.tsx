import { redirect } from "next/navigation";
import { Brand } from "@/components/hq/brand";
import { getOwner } from "@/lib/auth/guard";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  const o = await getOwner().catch(() => null);
  if (o) redirect(o.mfaVerified ? "/" : "/mfa");
  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4">
      <div className="aurora-orb -top-40 -right-32" />
      <div className="relative w-full max-w-sm rounded-2xl border bg-card p-8 shadow-sm">
        <Brand />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">
          Sign <span className="serif">in</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">We&apos;ll email you a one-time link. Then you&apos;ll enter your authenticator code.</p>
        <LoginForm />
      </div>
    </main>
  );
}
