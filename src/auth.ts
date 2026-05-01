// JWT (HS256) and password hashing using WebCrypto + PBKDF2.
// PBKDF2 is built-in to Workers; no WASM/argon2 dependency needed.

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64urlEncode(bytes: Uint8Array): string {
    let s = btoa(String.fromCharCode(...bytes));
    return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Uint8Array {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

// ---------- password hashing (PBKDF2-SHA256, 200k iters) ----------

const PBKDF2_ITERS = 200_000;
const PBKDF2_KEYLEN = 32;

export async function hashPassword(password: string): Promise<string> {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey(
        "raw", enc.encode(password), "PBKDF2", false, ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt, iterations: PBKDF2_ITERS, hash: "SHA-256" },
        key, PBKDF2_KEYLEN * 8,
    );
    return `pbkdf2$${PBKDF2_ITERS}$${b64urlEncode(salt)}$${b64urlEncode(new Uint8Array(bits))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
    const parts = stored.split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
    const iters = parseInt(parts[1], 10);
    const salt = b64urlDecode(parts[2]);
    const expected = b64urlDecode(parts[3]);
    const key = await crypto.subtle.importKey(
        "raw", enc.encode(password), "PBKDF2", false, ["deriveBits"],
    );
    const bits = new Uint8Array(await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt, iterations: iters, hash: "SHA-256" },
        key, expected.length * 8,
    ));
    if (bits.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < bits.length; i++) diff |= bits[i] ^ expected[i];
    return diff === 0;
}

// ---------- JWT (HS256) ----------

export type JwtPayload = {
    sub: number;       // user id
    username: string;
    iat: number;
    exp: number;
};

async function hmacKey(secret: string): Promise<CryptoKey> {
    return crypto.subtle.importKey(
        "raw", enc.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false, ["sign", "verify"],
    );
}

export async function signJwt(payload: JwtPayload, secret: string): Promise<string> {
    const header = { alg: "HS256", typ: "JWT" };
    const h = b64urlEncode(enc.encode(JSON.stringify(header)));
    const p = b64urlEncode(enc.encode(JSON.stringify(payload)));
    const data = `${h}.${p}`;
    const key = await hmacKey(secret);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
    return `${data}.${b64urlEncode(sig)}`;
}

export async function verifyJwt(token: string, secret: string): Promise<JwtPayload | null> {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [h, p, s] = parts;
    const key = await hmacKey(secret);
    const ok = await crypto.subtle.verify(
        "HMAC", key, b64urlDecode(s), enc.encode(`${h}.${p}`),
    );
    if (!ok) return null;
    let payload: JwtPayload;
    try {
        payload = JSON.parse(dec.decode(b64urlDecode(p)));
    } catch {
        return null;
    }
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
        return null;
    }
    return payload;
}

export function makeToken(userId: number, username: string, secret: string,
                          ttlSec = 60 * 60 * 24 * 7): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return signJwt(
        { sub: userId, username, iat: now, exp: now + ttlSec },
        secret,
    );
}
