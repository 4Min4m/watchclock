import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Shield } from "lucide-react";
import { useIsAdmin, type AdminDashboard } from "@/lib/admin";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { seo } from "@/lib/seo";
import { AdminOverview } from "@/components/admin/AdminOverview";
import { Announcements } from "@/components/admin/Announcements";
import { AdminModeration } from "@/components/moderation/AdminModeration";

type Tab = "overview" | "announce" | "moderation";

export const Route = createFileRoute("/_app/admin")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Admin", noindex: true }) }),
  validateSearch: (s: Record<string, unknown>): { tab?: Tab } =>
    s.tab === "announce" || s.tab === "moderation" || s.tab === "overview" ? { tab: s.tab } : {},
  component: AdminPage,
});

function AdminPage() {
  // The DB is the real gate: every admin RPC checks platform_admins. This only decides what to render.
  const { isAdmin, isLoading } = useIsAdmin();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [tab, setTabState] = useState<Tab>(search.tab ?? "overview");
  const setTab = (t: Tab) => {
    setTabState(t);
    void navigate({ search: t === "overview" ? {} : { tab: t }, replace: true });
  };
  const qc = useQueryClient();
  const userCount = qc.getQueryData<AdminDashboard>(["admin-dashboard"])?.users.total;

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-6 py-14">
        <div className="h-40 animate-pulse rounded-3xl bg-muted" />
      </div>
    );
  }

  if (!isAdmin) {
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

  return (
    <div className="mx-auto max-w-4xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader eyebrow="Internal" title="Admin" subtitle="Users, activity, announcements and moderation." />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="mb-6">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="announce">Announcements</TabsTrigger>
          <TabsTrigger value="moderation">Moderation</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <AdminOverview onOpenReports={() => setTab("moderation")} />
        </TabsContent>
        <TabsContent value="announce">
          <Announcements userCount={userCount} />
        </TabsContent>
        <TabsContent value="moderation">
          <AdminModeration />
        </TabsContent>
      </Tabs>
    </div>
  );
}
