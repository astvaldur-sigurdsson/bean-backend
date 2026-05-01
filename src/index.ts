import { hashPassword, verifyPassword, makeToken, verifyJwt } from "./auth";
import { serverSpin, ALLOWED_VARIANTS, ALLOWED_BETS_CENTS } from "./spin";

export interface Env {
    DB: D1Database;
    JWT_SECRET: string;          // wrangler secret
    ALLOWED_USERS: string;       // CSV of allowed usernames; empty = open
    STARTING_BALANCE_CENTS: string;
}

// ---- helpers ---------------------------------------------------------------

const CORS_HEADERS = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
    "access-control-max-age": "86400",
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", ...CORS_HEADERS, ...extra },
    });
}

function err(message: string, status = 400): Response {
    return json({ error: message }, status);
}

async function readJson<T = unknown>(req: Request): Promise<T | null> {
    try {
        return await req.json() as T;
    } catch {
        return null;
    }
}

async function getUserFromAuth(req: Request, env: Env) {
    const auth = req.headers.get("authorization") || "";
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (!m) return null;
    const payload = await verifyJwt(m[1], env.JWT_SECRET);
    if (!payload) return null;
    const row = await env.DB.prepare(
        "SELECT id, username, balance_cents FROM users WHERE id = ?",
    ).bind(payload.sub).first<{ id: number; username: string; balance_cents: number }>();
    return row ?? null;
}

function isAllowedUsername(username: string, env: Env): boolean {
    const list = (env.ALLOWED_USERS || "").split(",").map(s => s.trim()).filter(Boolean);
    if (list.length === 0) return true;
    return list.some(u => u.toLowerCase() === username.toLowerCase());
}

function validUsername(s: unknown): s is string {
    return typeof s === "string" && /^[a-zA-Z0-9_-]{3,32}$/.test(s);
}
function validPassword(s: unknown): s is string {
    return typeof s === "string" && s.length >= 6 && s.length <= 200;
}

// ---- handlers --------------------------------------------------------------

async function register(req: Request, env: Env) {
    const body = await readJson<{ username?: string; password?: string }>(req);
    if (!body || !validUsername(body.username) || !validPassword(body.password)) {
        return err("invalid username or password");
    }
    if (!isAllowedUsername(body.username, env)) {
        return err("registration closed", 403);
    }
    const existing = await env.DB.prepare(
        "SELECT id FROM users WHERE username = ?",
    ).bind(body.username).first();
    if (existing) return err("username taken", 409);

    const hash = await hashPassword(body.password);
    const balance = parseInt(env.STARTING_BALANCE_CENTS || "100000", 10);
    const now = Math.floor(Date.now() / 1000);
    const res = await env.DB.prepare(
        "INSERT INTO users (username, password_hash, balance_cents, created_at) " +
        "VALUES (?, ?, ?, ?)",
    ).bind(body.username, hash, balance, now).run();
    const userId = res.meta.last_row_id as number;
    const token = await makeToken(userId, body.username, env.JWT_SECRET);
    return json({ token, username: body.username, balanceCents: balance });
}

async function login(req: Request, env: Env) {
    const body = await readJson<{ username?: string; password?: string }>(req);
    if (!body || !validUsername(body.username) || !validPassword(body.password)) {
        return err("invalid credentials", 401);
    }
    const row = await env.DB.prepare(
        "SELECT id, password_hash, balance_cents FROM users WHERE username = ?",
    ).bind(body.username).first<{ id: number; password_hash: string; balance_cents: number }>();
    if (!row) return err("invalid credentials", 401);
    const ok = await verifyPassword(body.password, row.password_hash);
    if (!ok) return err("invalid credentials", 401);
    const token = await makeToken(row.id, body.username, env.JWT_SECRET);
    return json({ token, username: body.username, balanceCents: row.balance_cents });
}

async function me(req: Request, env: Env) {
    const u = await getUserFromAuth(req, env);
    if (!u) return err("unauthorized", 401);
    return json({ username: u.username, balanceCents: u.balance_cents });
}

async function spin(req: Request, env: Env) {
    const u = await getUserFromAuth(req, env);
    if (!u) return err("unauthorized", 401);
    const body = await readJson<{ variant?: string; betCents?: number }>(req);
    if (!body) return err("bad body");
    const variant = body.variant as any;
    if (!ALLOWED_VARIANTS.has(variant)) return err("bad variant");
    const bet = body.betCents ?? 0;
    if (!ALLOWED_BETS_CENTS.includes(bet)) return err("bad bet");
    if (u.balance_cents < bet) return err("insufficient balance", 402);

    const result = serverSpin(variant, bet);
    const newBalance = u.balance_cents - bet + result.payCents;
    const now = Math.floor(Date.now() / 1000);

    // Single transaction (D1 batches as atomic).
    await env.DB.batch([
        env.DB.prepare(
            "UPDATE users SET balance_cents = ? WHERE id = ?",
        ).bind(newBalance, u.id),
        env.DB.prepare(
            "INSERT INTO spins (user_id, variant, bet_cents, pay_cents, grid_json, created_at) " +
            "VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(u.id, variant, bet, result.payCents, JSON.stringify(result.grid), now),
    ]);

    return json({
        grid: result.grid,
        payCents: result.payCents,
        balanceCents: newBalance,
    });
}

async function history(req: Request, env: Env) {
    const u = await getUserFromAuth(req, env);
    if (!u) return err("unauthorized", 401);
    const url = new URL(req.url);
    const limit = Math.max(1, Math.min(100, parseInt(url.searchParams.get("limit") || "20", 10)));
    const rows = await env.DB.prepare(
        "SELECT variant, bet_cents, pay_cents, grid_json, created_at " +
        "FROM spins WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
    ).bind(u.id, limit).all();
    return json({
        spins: (rows.results || []).map((r: any) => ({
            variant: r.variant,
            betCents: r.bet_cents,
            payCents: r.pay_cents,
            grid: JSON.parse(r.grid_json),
            at: r.created_at,
        })),
    });
}

// ---- router ----------------------------------------------------------------

export default {
    async fetch(req: Request, env: Env): Promise<Response> {
        const url = new URL(req.url);
        if (req.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: CORS_HEADERS });
        }

        try {
            if (url.pathname === "/api/health") return json({ ok: true });
            if (url.pathname === "/api/register" && req.method === "POST") return register(req, env);
            if (url.pathname === "/api/login"    && req.method === "POST") return login(req, env);
            if (url.pathname === "/api/me"       && req.method === "GET")  return me(req, env);
            if (url.pathname === "/api/spin"     && req.method === "POST") return spin(req, env);
            if (url.pathname === "/api/history"  && req.method === "GET")  return history(req, env);
            return err("not found", 404);
        } catch (e: any) {
            return err(e?.message || "server error", 500);
        }
    },
};
