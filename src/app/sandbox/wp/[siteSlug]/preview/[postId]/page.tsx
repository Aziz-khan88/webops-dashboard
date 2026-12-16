import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { StatusBadge } from "@/components/shell/StatusBadge";

export const dynamic = "force-dynamic";

export default async function SandboxWpPreviewPage({
  params,
}: {
  params: Promise<{ siteSlug: string; postId: string }>;
}) {
  const { siteSlug, postId } = await params;
  const idNum = Number.parseInt(postId, 10);
  const db = getDb();

  const rows = Number.isNaN(idNum)
    ? []
    : await db
        .select()
        .from(schema.sandboxWpPosts)
        .where(
          and(
            eq(schema.sandboxWpPosts.siteSlug, siteSlug),
            eq(schema.sandboxWpPosts.id, idNum)
          )
        )
        .limit(1);

  const post = rows[0];

  if (!post) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#1a1a1a] p-6 text-[#ededed]">
        <div className="rounded-[8px] border border-[#2e2e2e] bg-[#202020] p-6 text-center">
          <h1 className="text-[16px] font-medium">Sandbox WordPress Post Not Found</h1>
          <Link href="/tasks" className="mt-3 inline-block text-[13px] text-[#9c84ff]">
            &larr; Back to Tasks
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#1a1a1a] px-4 py-8 text-[#ededed]">
      <div className="mx-auto max-w-[760px] rounded-[10px] border border-[#2e2e2e] bg-[#202020] p-6 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2a2a2a] pb-4">
          <div className="flex items-center gap-2">
            <StatusBadge
              label={post.status === "draft" ? "UNPUBLISHED DRAFT PREVIEW" : "PUBLISHED LIVE"}
              tone={post.status === "draft" ? "amber" : "emerald"}
            />
            <span className="font-mono text-[11px] text-[#8a8a8a]">
              Site: {post.siteSlug} · Post #{post.id} · Revision {post.revisionId}
            </span>
          </div>
          <Link href="/tasks" className="text-[12px] text-[#9c84ff] hover:underline">
            Back to Tasks
          </Link>
        </div>

        <h1 className="mt-5 text-[24px] font-medium tracking-[-0.4px] text-white">
          {post.title}
        </h1>
        <div className="mt-1 text-[12px] text-[#8a8a8a]">
          Author: {post.authorName} · Updated: {post.updatedAt.toLocaleString()}
        </div>

        <article className="mt-6 whitespace-pre-wrap rounded-[8px] border border-[#282828] bg-[#181818] p-5 text-[14px] leading-[1.7] text-[#dadada]">
          {post.content}
        </article>
      </div>
    </div>
  );
}
