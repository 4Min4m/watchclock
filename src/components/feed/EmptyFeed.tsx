import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { FollowSuggestions } from "./FollowSuggestions";

export function EmptyFeed() {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      {/* Small screens only: on large ones the feed's side column shows them */}
      {user && (
        <div className="lg:hidden">
          <FollowSuggestions />
        </div>
      )}

      <div className="rounded-3xl border border-border bg-card p-10 text-center">
        <Sparkles className="mx-auto h-8 w-8 text-primary" />
        <h3 className="mt-3 text-xl font-semibold">Your feed is quiet</h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Follow other members to see what they're watching. Use search (⌘K) to
          find people, or browse shows to get started.
        </p>
        <Button asChild className="mt-6">
          <Link to="/shows">Browse shows</Link>
        </Button>
      </div>
    </div>
  );
}
