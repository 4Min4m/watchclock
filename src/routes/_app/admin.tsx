import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Activity, MessageSquare, Film, Tv, UserPlus, Users, Shield } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { seo } from "@/lib/seo";
import { AdminModeration } from "@/components/moderation/AdminModeration";

export const Route = createFileRoute("/_app/admin")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Admin", noindex: true }) }),
  component: AdminPage,
});

interface Telemetry {
  total_registered_users: number;
  total_logged_episodes: number;
  total_comments_written: number;
  active_users_last_24h: number;
  new_users_last_7d: number;
  total_follows: number;
  shows_in_catalog: number;
}

function AdminPage() {
  const { user } = useAuth();

  // The DB is the real gate — this only decides whether to render the UI.
  // A non-admin who navigates here directly gets an RPC error, not data.
  const isAdmin = useQuery({
    enabled: !!user?.id,
    queryKey: ["is-admin", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("is_platform_admin");
      if (error) throw error;
      return Boolean(data);
    },
  });

  const stats = useQuery({
    enabled: isAdmin.data === true,
    queryKey: ["platform-telemetry"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_platform_telemetry");
      if (error) throw error;
      return (Array.isArray(data) ? data[0] : data) as Telemetry;
    },
  });

  if (isAdmin.isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-6 py-14">
        <div className="h-40 animate-pulse rounded-3xl bg-muted" />
      </div>
    );
  }

  if (!isAdmin.data) {
    return (
      <div className="mx-auto max-w-md px-6 py-24 text-center">
        <Shield className="mx-auto h-8 w-8 text-muted-foreground" />
        <h1 className="mt-4 text-xl font-semibold">Not authorized</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This page is restricted to platform administrators.
        </p>
        <Button asChild className="mt-6" variant="outline">
          <Link to="/dashboard">Back to dashboard</Link>
        </Button>
      </div>
    );
  }

  const d = stats.data;
  const tiles = [
    { icon: <Users className="h-4 w-4" />,        label: "Registered users", value: d?.total_registered_users },
    { icon: <UserPlus className="h-4 w-4" />,     label: "New this week",    value: d?.new_users_last_7d, accent: true },
    { icon: <Activity className="h-4 w-4" />,     label: "Active (24h)",     value: d?.active_users_last_24h, accent: true },
    { icon: <Film className="h-4 w-4" />,         label: "Episodes logged",  value: d?.total_logged_episodes },
    { icon: <MessageSquare className="h-4 w-4" />,label: "Comments",         value: d?.total_comments_written },
    { icon: <Users className="h-4 w-4" />,        label: "Follow edges",     value: d?.total_follows },
    { icon: <Tv className="h-4 w-4" />,           label: "Shows in catalog", value: d?.shows_in_catalog },
  ];

  return (
    <div className="mx-auto max-w-4xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Internal"
        title="Platform telemetry"
        subtitle="Live business metrics. Refreshes every minute."
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {tiles.map((t, i) => (
          <motion.div
            key={t.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.04 }}
            className={`rounded-2xl border p-5 ${
              t.accent
                ? "border-primary/40 bg-primary/[0.04]"
                : "border-border bg-card"
            }`}
          >
            <div className={`mb-2 ${t.accent ? "text-primary" : "text-muted-foreground"}`}>
              {t.icon}
            </div>
            <div className="text-2xl font-semibold tracking-tight">
              {stats.isLoading || t.value === undefined ? (
                <span className="inline-block h-7 w-16 animate-pulse rounded bg-muted" />
              ) : (
                t.value.toLocaleString()
              )}
            </div>
            <div className="mt-0.5 text-[11px] uppercase tracking-widest text-muted-foreground">
              {t.label}
            </div>
          </motion.div>
        ))}
      </div>

      <p className="mt-6 text-xs text-muted-foreground">
        The <span className="font-mono">active (24h)</span> figure counts distinct users who
        generated any activity — watching, rating, commenting, or following. Imports
        don't emit activity, so a bulk TV Time import won't inflate it.
      </p>

      <AdminModeration />
    </div>
  );
}