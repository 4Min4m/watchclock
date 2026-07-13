/// <reference types="https://esm.sh/@supabase/functions-js/src/edge-runtime.d.ts" />

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const SYSTEM_ACCOUNT_ID = "00000000-0000-0000-0000-000000000001";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const authHeader: string | null = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);

    // 1) Identify the caller FROM THEIR JWT. We deliberately never read a user
    //    id from the request body — accepting one would let any authenticated
    //    user delete any other account.
    const asUser: SupabaseClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );

    const { data: { user }, error: authError } = await asUser.auth.getUser();
    if (authError || !user) return json({ error: "Unauthorized" }, 401);

    if (user.id === SYSTEM_ACCOUNT_ID) {
      return json({ error: "Cannot delete the system account" }, 403);
    }

    // 2) Delete with the service role — server-side only, never shipped to the
    //    browser. Verified against Postgres: removing the auth.users row
    //    cascades through profiles to all 13 user-owned tables (watch history,
    //    watchlist, favorites, ratings, comments, follows, activities,
    //    completed_shows, import_jobs, ...). No manual cleanup required.
    const admin: SupabaseClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { autoRefreshToken: false, persistSession: false } },
    );

    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
    if (deleteError) {
      return json({ error: deleteError.message }, 500);
    }

    return json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return json({ error: message }, 500);
  }
});