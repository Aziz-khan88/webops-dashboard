"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Briefcase, Eye, EyeOff, KeyRound, Lock, Mail, User } from "lucide-react";
import { AuthVisualPanel } from "@/components/auth/AuthVisualPanel";

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [jobTitle, setJobTitle] = useState("Team Member");
  const [inviteCode, setInviteCode] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const strength = useMemo(() => {
    let score = 0;
    if (password.length >= 8) score++;
    if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
    if (/\d/.test(password)) score++;
    if (/[^A-Za-z0-9]/.test(password) && password.length >= 10) score++;
    const label =
      score === 0 ? "" : score === 1 ? "Weak" : score === 2 ? "Fair" : score === 3 ? "Good" : "Strong";
    return { score, label };
  }, [password]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!agreeTerms) {
      setError("Please accept the Workspace Security Policy.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, email, password, jobTitle, inviteCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not create account");
        return;
      }
      router.push("/");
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
        <div className="mx-auto my-8 w-full max-w-[380px]">
          <h1 className="text-[28px] font-semibold tracking-tight text-white">
            Create your workspace
          </h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-400">
            Set up your OpsPulse member account for live monitoring, uptime alerts, and tasks.
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-3.5 text-[13px]">
            <div>
              <label htmlFor="signup-name" className="mb-1.5 block text-[12px] font-medium text-slate-300">
                Full name
              </label>
              <div className="flex h-11 items-center gap-2.5 rounded-xl border border-[#252837] bg-[#121520] px-3.5 focus-within:border-[#7c5cff]">
                <User className="size-4 shrink-0 text-slate-500" />
                <input
                  id="signup-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full bg-transparent text-[13px] text-white placeholder-slate-500 outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="signup-email" className="mb-1.5 block text-[12px] font-medium text-slate-300">
                  Work email
                </label>
                <div className="flex h-11 items-center gap-2 rounded-xl border border-[#252837] bg-[#121520] px-3 focus-within:border-[#7c5cff]">
                  <Mail className="size-4 shrink-0 text-slate-500" />
                  <input
                    id="signup-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@opspulse.internal"
                    className="w-full bg-transparent text-[12px] text-white placeholder-slate-500 outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="signup-role" className="mb-1.5 block text-[12px] font-medium text-slate-300">
                  Designation
                </label>
                <div className="flex h-11 items-center gap-2 rounded-xl border border-[#252837] bg-[#121520] px-3 focus-within:border-[#7c5cff]">
                  <Briefcase className="size-4 shrink-0 text-slate-500" />
                  <select
                    id="signup-role"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    className="w-full bg-transparent text-[12px] text-white outline-none"
                  >
                    <option value="Team Member" className="bg-[#121520]">Team Member</option>
                    <option value="Production Manager" className="bg-[#121520]">Production Manager</option>
                    <option value="Developer" className="bg-[#121520]">Developer</option>
                  </select>
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="signup-invite" className="mb-1.5 block text-[12px] font-medium text-slate-300">
                Workspace Invite Code
              </label>
              <div className="flex h-11 items-center gap-2.5 rounded-xl border border-[#252837] bg-[#121520] px-3.5 focus-within:border-[#7c5cff]">
                <KeyRound className="size-4 shrink-0 text-slate-500" />
                <input
                  id="signup-invite"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="Ask Ahsan Sahal for workspace code"
                  className="w-full bg-transparent font-mono text-[13px] text-white placeholder-slate-500 outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="signup-password" className="mb-1.5 block text-[12px] font-medium text-slate-300">
                Password
              </label>
              <div className="flex h-11 items-center gap-2.5 rounded-xl border border-[#252837] bg-[#121520] px-3.5 focus-within:border-[#7c5cff]">
                <Lock className="size-4 shrink-0 text-slate-500" />
                <input
                  id="signup-password"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="8+ characters with number & symbol"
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

              {/* 4-Segment Password Strength Meter */}
              <div className="mt-2.5 flex items-center gap-2">
                <div className="grid flex-1 grid-cols-4 gap-1.5">
                  {[1, 2, 3, 4].map((idx) => (
                    <div
                      key={idx}
                      className={`h-1 rounded-full transition-colors ${
                        strength.score >= idx
                          ? strength.score >= 3
                            ? "bg-emerald-400"
                            : strength.score === 2
                            ? "bg-amber-400"
                            : "bg-rose-400"
                          : "bg-[#222638]"
                      }`}
                    />
                  ))}
                </div>
                {strength.label && (
                  <span
                    className={`text-[11px] font-semibold ${
                      strength.score >= 3
                        ? "text-emerald-400"
                        : strength.score === 2
                        ? "text-amber-300"
                        : "text-rose-400"
                    }`}
                  >
                    {strength.label}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                8+ characters with a number and a symbol
              </p>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 pt-1 text-[12px] text-slate-300">
              <input
                type="checkbox"
                checked={agreeTerms}
                onChange={(e) => setAgreeTerms(e.target.checked)}
                className="size-4 rounded border-[#2a2e3f] bg-[#121520] accent-[#7c5cff]"
              />
              <span>I agree to the Workspace Security Policy</span>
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
              {busy ? "Creating account..." : "Create account"}
            </button>
          </form>

          <p className="mt-5 text-center text-[12px] text-slate-400">
            Already have an account?{" "}
            <Link href="/login" className="font-medium text-[#8b72ff] hover:text-indigo-300">
              Sign in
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
      <AuthVisualPanel variant="signup" />
    </div>
  );
}
