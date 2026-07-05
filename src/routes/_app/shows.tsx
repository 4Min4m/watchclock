import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/shows")({
  ssr: false,
  component: () => <Outlet />,
});