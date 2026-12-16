"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, KeyRound, ShieldAlert } from "lucide-react";
import { StatusBadge } from "@/components/shell/StatusBadge";

function DelegatedPortalInner() {
  const searchParams = useSearchParams();
  const initialTicket = searchParams.get("ticket") || "";
  const exchangedRef = useRef(false);
  const [status, setStatus] = useState<"exchanging" | "confirmed" | "error">(
    initialTicket ? "exchanging" : "error"
  );
  const [result, setResult] = useState<{
    websiteName?: string;
    canonicalDomain?: string;
    targetType?: string;
    providerLabel?: string;
    operatorName?: string;
    confirmedAt?: string;
    error?: string;
  }>(initialTicket ? {} : { error: "Missing single-use delegated sign-in ticket." });

  useEffect(() => {
    if (exchangedRef.current) return;
    exchangedRef.current = true;
    const ticket = initialTicket;
    // Remove ticket from browser URL/history immediately so session tokens never persist in browser state
    if (typeof window !== "undefined" && window.location.search) {
      window.history.replaceState({}, "", "/sandbox/delegated-portal");
    }

    if (!ticket) {
      return;
    }

    fetch("/api/sandbox/delegated/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket }),
    })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) {
          setStatus("error");
          setResult({ error: d.error || "Ticket exchange failed" });
          return;
        }
        setStatus("confirmed");
        setResult(d);
      })
      .catch(() => {
        setStatus("error");
        setResult({ error: "Network error exchanging delegated ticket" });
      });
  }, [initialTicket]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#1a1a1a] p-4 text-[#ededed]">
      <div className="w-full max-w-[520px] rounded-[10px] border border-[#2e2e2e] bg-[#202020] p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="size-5 text-[#9c84ff]" />
            <h1 className="text-[16px] font-medium text-white">
              Authorized Delegated Portal (Test Provider)
            </h1>
          </div>
          <StatusBadge label="Sandbox SSO" tone="violet" />
        </div>

        {status === "exchanging" && (
          <div className="mt-5 text-[13px] text-[#8a8a8a]">
            Verifying single-use 60s delegated ticket...
          </div>
        )}

        {status === "confirmed" && (
          <div className="mt-5 space-y-3">
            <div className="flex items-center gap-2 rounded-[6px] border border-[rgba(63,179,127,0.3)] bg-[rgba(63,179,127,0.1)] p-3 text-[13px] text-[#6fc69f]">
              <CheckCircle2 className="size-4 shrink-0" />
              <span>
                Provider-confirmed delegated {result.targetType} session established for{" "}
                <strong>{result.canonicalDomain}</strong>.
              </span>
            </div>

            <div className="rounded-[6px] border border-[#2a2a2a] bg-[#181818] p-3.5 text-[12px] space-y-1.5">
              <div>
                <span className="text-[#8a8a8a]">Provider: </span>
                <span className="text-[#ededed]">{result.providerLabel}</span>
              </div>
              <div>
                <span className="text-[#8a8a8a]">Operator: </span>
                <span className="text-[#ededed]">{result.operatorName}</span>
              </div>
              <div>
                <span className="text-[#8a8a8a]">Audit Event Logged: </span>
                <span className="font-mono text-[#6fc69f]">provider_confirmed_signin</span>
              </div>
              <div>
                <span className="text-[#8a8a8a]">Confirmed At: </span>
                <span className="font-mono text-[#dadada]">{result.confirmedAt}</span>
              </div>
            </div>
          </div>
        )}

        {status === "error" && (
          <div className="mt-5 flex items-center gap-2 rounded-[6px] border border-[#421f2f] bg-[#2a1720] p-3 text-[13px] text-[#f07178]">
            <ShieldAlert className="size-4 shrink-0" />
            <span>{result.error}</span>
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <Link href="/" className="surface-control px-3 py-1.5 text-[12px] text-[#dadada]">
            Return to OpsPulse
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function DelegatedPortalPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#1a1a1a] text-[13px] text-[#8a8a8a]">
          Loading delegated sign-in...
        </div>
      }
    >
      <DelegatedPortalInner />
    </Suspense>
  );
}
