import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { Sidebar } from "@/components/layout/Sidebar";
import { supabase } from "@/lib/supabase"; // Added for direct session verification

export const Route = createFileRoute("/_app")({
  ssr: false,
  // Route guard that executes before component loading
  beforeLoad: async ({ location }) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      throw redirect({
        to: "/login",
        search: { redirect: location.href }, // Preserves current URL to redirect back after login
      });
    }
  },
  component: AppLayout,
});

function AppLayout() {
  // No need to check session, loading state, or handle Navigate redirects here anymore!
  // Authentication is already validated in the beforeLoad guard above before this component mounts.

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      <Sidebar />
      <main className="min-w-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}