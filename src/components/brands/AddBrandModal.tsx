"use client";

import React, { useState } from "react";
import { Globe, Loader2, Plus, X } from "lucide-react";

interface AddBrandModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (brandId: number, summaryMessage: string) => Promise<void>;
}

export function AddBrandModal({ open, onClose, onCreated }: AddBrandModalProps) {
  const [name, setName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [recordType, setRecordType] = useState<"in_house" | "client">("in_house");
  const [niche, setNiche] = useState("");
  const [trustpilotDomain, setTrustpilotDomain] = useState("");
  const [autoScrape, setAutoScrape] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    const trimmedName = name.trim();
    const trimmedUrl = websiteUrl.trim();
    if (!trimmedName) {
      setError("Brand name is required.");
      return;
    }

    setSubmitting(true);
    try {
      // 1. Create the brand record
      const cRes = await fetch("/api/clients", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          recordType,
          niche: niche.trim(),
          audience: "Customers & Prospects",
          accessGroup: "core_engineering",
        }),
      });
      const cData = await cRes.json();
      if (!cRes.ok || !cData.client?.id) {
        setError(cData.error || "Failed creating brand.");
        return;
      }

      const brandId = Number(cData.client.id);
      let inferredDomain = trustpilotDomain.trim();

      // 2. Link primary website if provided
      if (trimmedUrl) {
        const normalizedUrl = /^https?:\/\//i.test(trimmedUrl)
          ? trimmedUrl
          : `https://${trimmedUrl}`;
        try {
          if (!inferredDomain) {
            inferredDomain = new URL(normalizedUrl).hostname.replace(/^www\./i, "");
          }
        } catch {
          // ignore
        }

        const wRes = await fetch("/api/websites/onboard", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            clientId: brandId,
            name: trimmedName,
            url: normalizedUrl,
            ownershipType: recordType === "in_house" ? "company_managed" : "shared",
            runDiscoveryNow: false,
          }),
        });
        if (!wRes.ok) {
          const wErr = await wRes.json().catch(() => ({}));
          setError(
            `Brand created, but website could not be linked: ${wErr.error || "Invalid or duplicate URL"}`
          );
        }
      }

      // 3. Configure Trustpilot domain & daily tracking
      if (inferredDomain) {
        await fetch(`/api/brands/${brandId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            trustpilotDomain: inferredDomain,
            trustpilotEnabled: true,
            socialScrapeEnabled: true,
          }),
        });
      }

      let message = `Added brand "${trimmedName}".`;

      // 4. Optional immediate social scrape
      if (autoScrape && trimmedUrl) {
        const sRes = await fetch(`/api/brands/${brandId}/social-scrape`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ deepMode: "auto", maxPagesPerSite: 4 }),
        });
        if (sRes.ok) {
          const sJson = await sRes.json();
          const r = sJson.result;
          message = `Added "${trimmedName}" & scraped ${r.linksChecked} social link(s) across ${r.pagesCrawled} page(s) (${r.activeCount} live, ${r.brokenCount} broken).`;
        }
      }

      setName("");
      setWebsiteUrl("");
      setNiche("");
      setTrustpilotDomain("");
      await onCreated(brandId, message);
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-[#2a2f42] bg-[#121624] p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1f2433] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300">
              <Globe className="size-4" />
            </div>
            <div>
              <h2 className="text-[16px] font-bold text-white">Add Brand to Monitor</h2>
              <p className="text-[12px] text-slate-400">
                Link a brand website to auto-scrape social links and track Trustpilot reviews.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#1b2030] hover:text-white"
            aria-label="Close modal"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-[12px] text-rose-200">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11.5px] font-semibold text-slate-300">
                Brand Name *
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Book Writing US"
                className="mt-1 h-10 w-full rounded-xl border border-[#2a2f42] bg-[#0d111c] px-3 text-[13px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11.5px] font-semibold text-slate-300">
                Category
              </label>
              <select
                value={recordType}
                onChange={(e) => setRecordType(e.target.value as "in_house" | "client")}
                className="mt-1 h-10 w-full rounded-xl border border-[#2a2f42] bg-[#0d111c] px-3 text-[13px] text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="in_house">In-House Brand</option>
                <option value="client">Client Brand</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11.5px] font-semibold text-slate-300">
              Primary Website URL *
            </label>
            <input
              required
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="https://example.com/"
              className="mt-1 h-10 w-full rounded-xl border border-[#2a2f42] bg-[#0d111c] px-3 text-[13px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11.5px] font-semibold text-slate-300">
                Trustpilot Domain (optional)
              </label>
              <input
                value={trustpilotDomain}
                onChange={(e) => setTrustpilotDomain(e.target.value)}
                placeholder="Auto-filled from website"
                className="mt-1 h-10 w-full rounded-xl border border-[#2a2f42] bg-[#0d111c] px-3 text-[13px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11.5px] font-semibold text-slate-300">
                Industry / Niche (optional)
              </label>
              <input
                value={niche}
                onChange={(e) => setNiche(e.target.value)}
                placeholder="e.g. Digital Marketing"
                className="mt-1 h-10 w-full rounded-xl border border-[#2a2f42] bg-[#0d111c] px-3 text-[13px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 rounded-xl border border-[#1f2433] bg-[#0d111c] px-3.5 py-2.5 text-[12.5px] text-slate-200">
            <input
              type="checkbox"
              checked={autoScrape}
              onChange={(e) => setAutoScrape(e.target.checked)}
              className="size-4 accent-indigo-500"
            />
            <span>Immediately deep-scrape social links &amp; check activity after adding</span>
          </label>

          <div className="flex items-center justify-end gap-2 border-t border-[#1f2433] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-xl border border-[#2a2f42] bg-[#161a29] px-4 text-[12.5px] font-medium text-slate-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn-primary-violet inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[12.5px] font-semibold disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  <span>Adding &amp; Scraping...</span>
                </>
              ) : (
                <>
                  <Plus className="size-4" />
                  <span>Add Brand</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
