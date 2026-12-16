"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Download, ShieldCheck, Upload } from "lucide-react";
import { AppShell } from "@/components/shell/AppShell";
import { StatusBadge } from "@/components/shell/StatusBadge";

interface PreviewResponse {
  fileName: string;
  keptHeaders: string[];
  skippedSecretColumns: string[];
  suggestedMapping: Record<string, string>;
  previewRows: Array<{
    rowIndex: number;
    canonicalDomain: string;
    clientName: string;
    siteName: string;
    platform: string;
    needsVaultLink: boolean;
    status: "new" | "conflict" | "invalid";
    conflictFields: string[];
    error?: string;
    mappedValues: Record<string, string>;
  }>;
  missingVaultCount: number;
}

const TARGET_FIELDS = [
  { key: "clientName", label: "Client / Brand" },
  { key: "name", label: "Site Name" },
  { key: "url", label: "Live URL / Domain" },
  { key: "platform", label: "Platform" },
  { key: "ownershipType", label: "Ownership" },
  { key: "adminUrl", label: "Admin URL" },
  { key: "humanVaultRef", label: "Opaque Vault Ref" },
  { key: "registrarName", label: "Registrar" },
  { key: "dnsProvider", label: "DNS Provider" },
  { key: "repoUrl", label: "Repository URL" },
  { key: "declaredBranch", label: "Production Branch" },
  { key: "domainExpiryDate", label: "Domain Expiry" },
  { key: "sslExpiryDate", label: "SSL Expiry" },
  { key: "hostingExpiryDate", label: "Hosting Expiry" },
];

export default function SpreadsheetImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [csvTextFallback, setCsvTextFallback] = useState<string>("");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [conflictStrategy, setConflictStrategy] = useState<"skip" | "fill_empty" | "update">(
    "fill_empty"
  );
  const [commitResult, setCommitResult] = useState<{
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    conflictCount: number;
    missingVaultRecords: string[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function runPreview(customMapping?: Record<string, string>, overrideCsv?: string) {
    setBusy(true);
    setError("");
    setCommitResult(null);
    try {
      let res: Response;
      if (file && !overrideCsv) {
        const fd = new FormData();
        fd.append("file", file);
        if (customMapping) fd.append("mapping", JSON.stringify(customMapping));
        res = await fetch("/api/imports/preview", { method: "POST", body: fd });
      } else {
        res = await fetch("/api/imports/preview", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            fileName: "sample-import.csv",
            csvText: overrideCsv ?? csvTextFallback,
            mapping: customMapping,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to parse spreadsheet");
        return;
      }
      setPreview(data);
      setMapping(data.suggestedMapping ?? {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload error");
    } finally {
      setBusy(false);
    }
  }

  async function loadSampleCsv() {
    const res = await fetch("/api/imports/sample");
    const text = await res.text();
    const withSecretDemo = `${text.split("\n")[0]},wp_password,api_token\n${text
      .split("\n")
      .slice(1)
      .map((line) => `${line},SECRET_IGNORED,TOKEN_IGNORED`)
      .join("\n")}`;
    setFile(null);
    setCsvTextFallback(withSecretDemo);
    await runPreview(undefined, withSecretDemo);
  }

  async function handleCommit() {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/imports/commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileName: preview.fileName,
          previewRows: preview.previewRows,
          skippedSecretColumns: preview.skippedSecretColumns,
          defaultConflictStrategy: conflictStrategy,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Import commit failed");
        return;
      }
      setCommitResult(data);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell breadcrumbRoot="Websites" breadcrumbPage="Spreadsheet Migration">
      <div className="mx-auto max-w-[1160px] space-y-6 px-4 py-6 lg:px-7">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2433] pb-5">
          <div>
            <Link
              href="/websites"
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-400 hover:text-white"
            >
              <ArrowLeft className="size-3.5" />
              <span>Back to Websites</span>
            </Link>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-white">
              Spreadsheet Migration (.xlsx / .csv)
            </h1>
            <p className="mt-1 text-[13px] text-slate-400">
              Column mapping, duplicate conflict resolution, idempotent re-imports, and automatic
              secret-column stripping.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/imports/sample"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2a2a33] bg-[#161822] px-3.5 text-[12px] font-medium text-slate-200 hover:border-[#3c3f52] hover:text-white"
            >
              <Download className="size-3.5 text-indigo-400" />
              <span>Sample CSV</span>
            </a>
            <button
              type="button"
              onClick={loadSampleCsv}
              disabled={busy}
              className="inline-flex h-9 items-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 text-[12px] font-medium text-indigo-300 hover:bg-indigo-500/20 hover:text-white"
            >
              Preview Sample (w/ Secret Test)
            </button>
          </div>
        </div>

        {/* Upload Card */}
        <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
          <div className="mb-3 text-[13px] font-semibold text-white">Upload Inventory Spreadsheet</div>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed border-[#2a2a33] bg-[#0e1017] p-4">
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="text-[12px] text-slate-300 file:mr-3 file:rounded-xl file:border file:border-[#2a2a33] file:bg-[#161822] file:px-3.5 file:py-2 file:text-[12px] file:font-medium file:text-white hover:file:border-indigo-500/50"
            />
            <button
              type="button"
              disabled={!file || busy}
              onClick={() => runPreview()}
              className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12px] font-medium"
            >
              <Upload className="size-3.5" />
              <span>{busy ? "Parsing..." : "Upload & Preview"}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[12px] text-rose-300">
            {error}
          </div>
        )}

        {preview && (
          <>
            {preview.skippedSecretColumns.length > 0 && (
              <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-[12px] text-emerald-300">
                <ShieldCheck className="size-4 shrink-0" />
                <span>
                  Stripped secret columns before preview &amp; storage:{" "}
                  <strong className="font-mono">{preview.skippedSecretColumns.join(", ")}</strong>.
                  Their values were never stored or logged.
                </span>
              </div>
            )}

            {/* Column Mapping */}
            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-white">Column Mapping</h2>
                <button
                  type="button"
                  onClick={() => runPreview(mapping)}
                  disabled={busy}
                  className="rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-1.5 text-[12px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white"
                >
                  Re-preview Mapping
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                {TARGET_FIELDS.map((f) => (
                  <div key={f.key}>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">{f.label}</label>
                    <select
                      value={mapping[f.key] ?? ""}
                      onChange={(e) =>
                        setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))
                      }
                      className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-2.5 text-[11px] text-slate-100 outline-none focus:border-indigo-500/60"
                    >
                      <option value="" className="bg-[#161822]">
                        (Unmapped)
                      </option>
                      {preview.keptHeaders.map((h) => (
                        <option key={h} value={h} className="bg-[#161822]">
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            {/* Preview Table + Conflict Strategy */}
            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-[13px] font-medium text-slate-200">
                  Preview ({preview.previewRows.length} rows · {preview.missingVaultCount} missing
                  vault ref)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-[12px] text-slate-400">Conflict handling:</label>
                  <select
                    value={conflictStrategy}
                    onChange={(e) =>
                      setConflictStrategy(e.target.value as "skip" | "fill_empty" | "update")
                    }
                    className="h-9 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] text-slate-100 outline-none focus:border-indigo-500/60"
                  >
                    <option value="skip" className="bg-[#161822]">Skip duplicates</option>
                    <option value="fill_empty" className="bg-[#161822]">Fill empty fields only</option>
                    <option value="update" className="bg-[#161822]">Overwrite mapped fields</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCommit}
                    className="btn-primary-violet h-9 rounded-xl px-4 text-[12px] font-medium"
                  >
                    {busy ? "Importing..." : "Commit Import"}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead>
                    <tr className="border-b border-[#2a2a33] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <th className="py-2.5 pr-3">#</th>
                      <th className="py-2.5 pr-3">Domain</th>
                      <th className="py-2.5 pr-3">Client</th>
                      <th className="py-2.5 pr-3">Platform</th>
                      <th className="py-2.5 pr-3">Vault Status</th>
                      <th className="py-2.5 pr-3">Import Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222533]">
                    {preview.previewRows.map((r) => (
                      <tr key={r.rowIndex} className="transition-colors hover:bg-[#0e1017]/80">
                        <td className="py-2.5 pr-3 text-slate-500">{r.rowIndex}</td>
                        <td className="py-2.5 pr-3 font-medium text-white">{r.canonicalDomain}</td>
                        <td className="py-2.5 pr-3 text-slate-300">{r.clientName}</td>
                        <td className="py-2.5 pr-3 text-slate-300">{r.platform}</td>
                        <td className="py-2.5 pr-3">
                          {r.needsVaultLink ? (
                            <StatusBadge label="Needs vault link" tone="amber" />
                          ) : (
                            <StatusBadge label="Vault ref present" tone="emerald" />
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          <StatusBadge
                            label={
                              r.status === "conflict"
                                ? `Conflict (${r.conflictFields.join(", ") || "duplicate"})`
                                : r.status
                            }
                            tone={
                              r.status === "new"
                                ? "emerald"
                                : r.status === "conflict"
                                ? "amber"
                                : "crimson"
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {commitResult && (
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-[13px]">
            <div className="flex items-center gap-2 font-semibold text-emerald-300">
              <CheckCircle2 className="size-4" />
              <span>
                Import Complete: {commitResult.createdCount} created, {commitResult.updatedCount}{" "}
                updated, {commitResult.skippedCount} skipped
              </span>
            </div>
            {commitResult.missingVaultRecords.length > 0 && (
              <div className="mt-2 text-[12px] text-amber-300">
                Records still missing a vault reference:{" "}
                <span className="font-mono">{commitResult.missingVaultRecords.join(", ")}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
