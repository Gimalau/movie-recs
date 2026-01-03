import { signIn } from "next-auth/react";
import { useState } from "react";

export default function SignInPage() {
  const [email, setEmail] = useState("demo@demo.com");
  const [password, setPassword] = useState("demo123");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const res = await signIn("credentials", {
      email,
      password,
      redirect: true,
      callbackUrl: "/",
    });

    // de obicei redirect-ul se întâmplă automat, dar păstrăm pentru claritate
    if ((res as any)?.error) setError("Invalid credentials. Try demo@demo.com / demo123");
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-md px-4 py-16">
        <h1 className="text-3xl font-bold">Sign in</h1>
        <p className="mt-2 text-slate-300">
          Use: <span className="text-slate-100">demo@demo.com</span> /{" "}
          <span className="text-slate-100">demo123</span>
        </p>

        <form onSubmit={onSubmit} className="mt-6 space-y-3">
          <input
            className="w-full rounded-xl bg-slate-900 px-4 py-3 ring-1 ring-slate-800 outline-none"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            placeholder="Email"
          />
          <input
            className="w-full rounded-xl bg-slate-900 px-4 py-3 ring-1 ring-slate-800 outline-none"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            placeholder="Password"
          />
          <button className="w-full rounded-xl bg-slate-100 px-4 py-3 font-semibold text-slate-950">
            Sign in
          </button>
        </form>

        {error && (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-red-200">
            {error}
          </div>
        )}
      </div>
    </main>
  );
}