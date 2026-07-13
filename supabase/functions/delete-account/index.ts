import { createClient } from "npm:@supabase/supabase-js@2";

Deno.serve(async (req) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: cors });
  }

  try {
    const auth = req.headers.get("Authorization");
    if (!auth) {
      return new Response(JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...cors, "Content-Type": "application/json" } });
    }

    // 1) Identify the caller FROM THE JWT. We never accept a user id from the
    //    request body — that would let anyone delete anyone.
    const asUser = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } },
    );
    const { data: { user }, error: authErr } = await asUser.auth.getUser();
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...cors, "Content-Type": "application/json" } });
    }

    // Never allow deleting the system account.
    if (user.id === "00000000-0000-0000-0000-000000000001") {
      return new Response(JSON.stringify({ error: "Cannot delete system account" }),
        { status: 403, headers: { ...cors, "Content-Type": "application/json" } });
    }

    // 2) Delete with the service role. Verified against Postgres: removing the
    //    auth.users row cascades through profiles to all 13 user-owned tables
    //    (history, watchlist, favorites, ratings, comments, follows, activities,
    //    completed_shows, import_jobs...). No manual cleanup needed.
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,   // server-side ONLY
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
    const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
    if (delErr) throw delErr;

    return new Response(JSON.stringify({ success: true }),
      { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});