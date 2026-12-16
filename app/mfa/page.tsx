import { redirect } from "next/navigation";
import { Brand } from "@/components/hq/brand";
import { getOwner } from "@/lib/auth/guard";
import { MfaForm } from "./mfa-form";

export const metadata = { title: "Authenticator" };

export default async function MfaPage() {
  const o = await getOwner();
  if (!o) redirect("/login");
  if (o.mfaVerified) redirect("/");
  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4">
      <div className="aurora-orb -bottom-40 -left-32" />
      <div className="relative w-full max-w-sm rounded-2xl border bg-card p-8 shadow-sm">
        <Brand />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">
          {o.mfaEnrolled ? (
            <>
              Authenticator <span className="serif">code</span>
            </>
          ) : (
            <>
              Set up your <span className="serif">authenticator</span>
            </>
          )}
        </h1>
        <MfaForm enrolled={o.mfaEnrolled} />
      </div>
    </main>
  );
}
