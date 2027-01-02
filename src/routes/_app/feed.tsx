import { createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { LoadError } from "@/components/errors/LoadError";
import { loadFailed } from "@/lib/load-error";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import type { ActivityItem } from "@/lib/types";
import { seo } from "@/lib/seo";
import { ActivityCard } from "@/components/feed/ActivityCard";
import { FollowSuggestions } from "@/components/feed/FollowSuggestions";
import { TrendingRail } from "@/components/feed/TrendingRail";
import { EmptyFeed } from "@/components/feed/EmptyFeed";

export const Route = createFileRoute("/_app/feed")({
  ssr: false,
  head: () => ({ 
    meta: seo({ 
      title: "Activity", 
      description: "What the people you follow are watching right now." 
    }) 
  }),
  component: FeedPage,
});

const PAGE_SIZE = 20;

function FeedPage() {
  const { user } = useAuth();

  /**
   * Keyset pagination: each page asks for items strictly older than the
   * oldest item we already have. Unlike offset paging, new activity arriving
   * mid-scroll can't shift rows across page boundaries and cause duplicates.
   */
  const feed = useInfiniteQuery({
    enabled: !!user?.id,
    queryKey: ["activity-feed", user?.id],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.rpc("get_activity_feed", {
        p_limit: PAGE_SIZE,
        p_before: pageParam,
      });
      if (error) throw error;
      return (data ?? []) as ActivityItem[];
    },
    getNextPageParam: (lastPage) =>
      lastPage.length < PAGE_SIZE ? undefined : lastPage[lastPage.length - 1].created_at,
  });

  const items = feed.data?.pages.flat() ?? [];

  // Auto-load when the sentinel scrolls into view.
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !feed.hasNextPage) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !feed.isFetchingNextPage) feed.fetchNextPage();
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [feed.hasNextPage, feed.isFetchingNextPage, feed]);

  return (
    <div className="mx-auto max-w-6xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Community"
        title="Activity"
        subtitle="What the people you follow are watching."
      />

      <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
        {/* Main timeline */}
        <div>
          {feed.isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted" />
              ))}
            </div>
          ) : loadFailed(feed) ? (
            <LoadError what="your feed" error={feed.error} />
          ) : items.length === 0 ? (
            <EmptyFeed />
          ) : (
            <>
              {/* The side column is hidden on small screens, and one announcement is enough to
                  make a new user's feed "not empty", so phones get the suggestions here. */}
              <div className="lg:hidden">
                <FollowSuggestions />
              </div>
              <div className="space-y-2">
                {items.map((item, i) => (
                  <ActivityCard key={item.group_key} item={item} index={i} />
                ))}
              </div>

              <div ref={sentinel} className="h-10" />

              {feed.isFetchingNextPage && (
                <div className="flex justify-center py-4">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              )}
              {!feed.hasNextPage && items.length > 0 && (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  You're all caught up.
                </p>
              )}
            </>
          )}
        </div>

        {/* Trending rail */}
        <aside className="hidden lg:block">
          <FollowSuggestions />
          <TrendingRail />
        </aside>
      </div>
    </div>
  );
}
