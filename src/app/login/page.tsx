"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Lock, Mail } from "lucide-react";
import { AuthVisualPanel } from "@/components/auth/AuthVisualPanel";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, rememberMe }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Invalid email or password");
        return;
      }

      let target = "/";
      if (typeof window !== "undefined") {
        const sp = new URLSearchParams(window.location.search);
        const nextParam = sp.get("next");
        if (nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//")) {
          target = nextParam;
        }
      }
      router.push(target);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-[#0b0d14] text-slate-100 lg:grid-cols-[minmax(440px,44%)_1fr]">
      {/* Left Auth Form Column */}
      <div className="flex flex-col justify-between px-6 py-8 sm:px-12 lg:px-14">
        {/* Brand Header */}
        <div className="flex items-center gap-3">
          <div className="flex size-9 items-end justify-center gap-[2.5px] rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 pb-2 shadow-lg shadow-indigo-500/20">
            <span className="h-[7px] w-[4px] rounded-full bg-white/80" />
            <span className="h-[11px] w-[4px] rounded-full bg-white/90" />
            <span className="h-[16px] w-[4px] rounded-full bg-white" />
          </div>
          <div className="leading-tight">
            <div className="text-[14px] font-semibold text-white">OpsPulse</div>
            <div className="text-[11px] text-slate-500">WebOps Management</div>
          </div>
        </div>

        {/* Form Container */}
        <div className="mx-auto my-10 w-full max-w-[380px]">
          <h1 className="text-[28px] font-semibold tracking-tight text-white">Welcome back</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-400">
            Sign in to OpsPulse to view live site status, UP &rarr; DOWN alerts, and team tasks.
          </p>

          <form onSubmit={handleSubmit} className="mt-7 space-y-4 text-[13px]">
            <div>
              <label htmlFor="login-email" className="mb-1.5 block text-[12px] font-medium text-slate-300">
                Work email
              </label>
              <div className="flex h-11 items-center gap-2.5 rounded-xl border border-[#252837] bg-[#121520] px-3.5 transition focus-within:border-[#7c5cff]">
                <Mail className="size-4 shrink-0 text-slate-500" />
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@opspulse.internal"
                  className="w-full bg-transparent text-[13px] text-white placeholder-slate-500 outline-none"
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="login-password" className="text-[12px] font-medium text-slate-300">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => setForgotOpen((v) => !v)}
                  className="text-[12px] font-medium text-[#8b72ff] hover:text-indigo-300"
                >
                  Forgot password?
                </button>
              </div>
              <div className="flex h-11 items-center gap-2.5 rounded-xl border border-[#252837] bg-[#121520] px-3.5 transition focus-within:border-[#7c5cff]">
                <Lock className="size-4 shrink-0 text-slate-500" />
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full bg-transparent text-[13px] text-white placeholder-slate-500 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="text-slate-500 hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>

            {forgotOpen && (
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2.5 text-[12px] text-indigo-200">
                Please contact <strong>Ahsan Sahal</strong> (Head of Development) to reset workspace
                credentials.
              </div>
            )}

            <label className="flex cursor-pointer items-center gap-2.5 text-[12px] text-slate-300">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="size-4 rounded border-[#2a2e3f] bg-[#121520] accent-[#7c5cff]"
              />
              <span>Keep me signed in for 30 days</span>
            </label>

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[12px] text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="h-11 w-full rounded-xl bg-[#7c5cff] text-[13px] font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:bg-[#6d4aff] disabled:opacity-60"
            >
              {busy ? "Signing in..." : "Sign in"}
            </button>
          </form>

          <p className="mt-6 text-center text-[12px] text-slate-400">
            New to OpsPulse?{" "}
            <Link href="/signup" className="font-medium text-[#8b72ff] hover:text-indigo-300">
              Create an account
            </Link>
          </p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span>&copy; 2026 OpsPulse WebOps</span>
          <div className="flex items-center gap-4">
            <span>Zero-Secret Vault</span>
            <span>RBAC Protected</span>
          </div>
        </div>
      </div>

      {/* Right Split Visual Panel */}
      <AuthVisualPanel variant="login" />
    </div>
  );
}
