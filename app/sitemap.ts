import { execSync } from "node:child_process";
import type { MetadataRoute } from "next";
import { blogPath, getPosts, lastModified, postUrl } from "@/lib/blog";
import { site } from "@/lib/site";

export const dynamic = "force-static";

// The home page changes when its own copy does, or when a post joins the list
// at its top. So its date is the later of the newest post and the last commit
// that touched the page's sources. A date that moved on every build would
// teach crawlers to ignore it, which is why this is not the build time.
function homeLastModified(newestPost?: string): string | undefined {
  let committed: string | undefined;
  try {
    committed =
      execSync("git log -1 --format=%cs -- app/page.tsx lib/site.ts public/Resume.pdf", {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || undefined;
  } catch {
    // No git here (a tarball build, say): the newest post still gives a date.
  }
  return [newestPost?.slice(0, 10), committed].filter((d): d is string => Boolean(d)).sort().at(-1);
}

export default function sitemap(): MetadataRoute.Sitemap {
  const posts = getPosts();
  const newest = posts.map(lastModified).sort().at(-1);
  const home = homeLastModified(newest);
  return [
    { url: `${site.url}/`, ...(home ? { lastModified: home } : {}), changeFrequency: "monthly", priority: 1 },
    {
      url: `${site.url}${blogPath}`,
      ...(newest ? { lastModified: newest } : {}),
      changeFrequency: "weekly",
      priority: 0.8,
    },
    ...posts.map((post) => ({
      url: postUrl(post.slug),
      lastModified: lastModified(post),
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
  ];
}
