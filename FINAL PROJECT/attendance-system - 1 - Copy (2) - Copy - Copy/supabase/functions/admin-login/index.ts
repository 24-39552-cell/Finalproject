const ADMIN_USERNAME = "admin";
const ADMIN_EMAIL = "admin@school.edu.ph";
const ADMIN_PASSWORD_HASH =
  "$pbkdf2-sha256$600000$BfyM9ZXkehAvpq4Gp21i4Q==$z7VdwyXDoBSuve/+1wg1WMM22w47zHLniFpwKri/5f0=";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function decodeBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function encodeBase64(value: Uint8Array): string {
  let binary = "";
  value.forEach((byte) => binary += String.fromCharCode(byte));
  return btoa(binary);
}

async function createUnusableProfileHash(): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const randomPassword = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey("raw", randomPassword, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 },
    key,
    256,
  );
  return "$pbkdf2-sha256$600000$" + encodeBase64(salt) + "$" +
    encodeBase64(new Uint8Array(bits));
}

function getAdminPasswordHashParts() {
  const parts = ADMIN_PASSWORD_HASH.split("$");
  if (parts.length !== 5 || parts[1] !== "pbkdf2-sha256") return null;

  const iterations = Number(parts[2]);
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 2000000) return null;

  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = decodeBase64(parts[3]);
    expected = decodeBase64(parts[4]);
  } catch {
    return null;
  }
  if (!salt.length || expected.length !== 32) return null;
  return { iterations, salt, expected };
}

async function verifyAdminPassword(password: string, hash: ReturnType<typeof getAdminPasswordHashParts>): Promise<boolean> {
  if (!hash) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: hash.salt, iterations: hash.iterations },
    key,
    hash.expected.length * 8,
  );
  return constantTimeEqual(new Uint8Array(bits), hash.expected);
}

async function supabaseRequest(path: string, method = "GET", body?: unknown) {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) throw new Error("Supabase server credentials are not configured.");

  const headers: Record<string, string> = {
    apikey: serviceKey,
    Authorization: "Bearer ".concat(serviceKey),
    Prefer: "return=representation,resolution=merge-duplicates",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const result = await fetch(url + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await result.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error("Supabase returned an unreadable response.");
  }
  if (!result.ok) {
    throw new Error(data?.msg || data?.message || data?.error_description || "Supabase request failed.");
  }
  return data;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") return jsonResponse(405, { error: "Method not allowed." });

  try {
    const body = await request.json();
    if (!body || typeof body.username !== "string" ||
        body.username.toLowerCase() !== ADMIN_USERNAME ||
        typeof body.password !== "string" || !body.password) {
      return jsonResponse(401, { error: "Invalid username or password." });
    }
    if (!await verifyAdminPassword(body.password, getAdminPasswordHashParts())) {
      return jsonResponse(401, { error: "Invalid username or password." });
    }

    let authUser: any = null;
    let allUsersScanned = false;
    for (let page = 1; page <= 20; page++) {
      const users = await supabaseRequest("/auth/v1/admin/users?page=" + page + "&per_page=1000");
      authUser = (users?.users || []).find(
        (user: any) => String(user.email || "").toLowerCase() === ADMIN_EMAIL,
      );
      if (authUser) break;
      if ((users?.users || []).length < 1000) {
        allUsersScanned = true;
        break;
      }
    }
    if (!authUser && !allUsersScanned) {
      throw new Error("Could not locate the administrator Auth account.");
    }

    const authPayload = {
      email: ADMIN_EMAIL,
      password: body.password,
      email_confirm: true,
      user_metadata: { full_name: "System Administrator" },
    };
    if (authUser) {
      authUser = await supabaseRequest(
        "/auth/v1/admin/users/" + authUser.id,
        "PUT",
        authPayload,
      );
    } else {
      authUser = await supabaseRequest("/auth/v1/admin/users", "POST", authPayload);
    }
    const authId = authUser?.user?.id || authUser?.id;
    if (!authId) throw new Error("Supabase did not return the administrator identity.");

    const profiles = await supabaseRequest(
      "/rest/v1/users?or=(username.eq." + ADMIN_USERNAME +
        ",email.eq." + ADMIN_EMAIL + ")&select=id,username,email,role&limit=2",
    );
    if (profiles.length > 1 || profiles.some((profile: any) =>
      profile.username !== ADMIN_USERNAME || profile.email !== ADMIN_EMAIL ||
      profile.role !== "Administrator"
    )) {
      throw new Error("Administrator profile conflicts with an existing user record.");
    }

    const profilePayload = {
      username: ADMIN_USERNAME,
      email: ADMIN_EMAIL,
      password_hash: await createUnusableProfileHash(),
      role: "Administrator",
      full_name: "System Administrator",
      is_active: true,
    };
    let profile: any;
    if (profiles.length === 1) {
      const rows = await supabaseRequest(
        "/rest/v1/users?id=eq." + profiles[0].id +
          "&select=id,username,email,role,full_name",
        "PATCH",
        profilePayload,
      );
      profile = rows?.[0];
    } else {
      const rows = await supabaseRequest(
        "/rest/v1/users?on_conflict=username&select=id,username,email,role,full_name",
        "POST",
        profilePayload,
      );
      profile = rows?.[0];
    }
    if (!profile || profile.role !== "Administrator") {
      throw new Error("Administrator profile could not be provisioned.");
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ||
      "sb_publishable_-iNrmwr-Ze4ey9qqsS11AQ_dh0QJDOk";
    if (!supabaseUrl) throw new Error("Supabase URL is not configured.");
    const login = await fetch(supabaseUrl + "/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: body.password }),
    });
    const session = await login.json();
    if (!login.ok || !session.access_token || !session.user?.id || session.user.id !== authId) {
      throw new Error("Supabase Auth could not create the administrator session.");
    }

    return jsonResponse(200, {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      user: { id: session.user.id, email: session.user.email },
      profile,
    });
  } catch (error) {
    console.error("Administrator login failed:", error);
    return jsonResponse(500, { error: "Administrator login could not be completed." });
  }
});
