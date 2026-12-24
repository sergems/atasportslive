import crypto from "node:crypto";
import { logger } from "./logger";
import type { PawapayEnvironment } from "./pawapay";

export type HeaderMap = Record<string, string | string[] | undefined>;

function getHeader(headers: HeaderMap, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const value = headers[key];
      return Array.isArray(value) ? value.join(", ") : value;
    }
  }
  return undefined;
}

export function hasPawapaySignatureHeaders(headers: HeaderMap): boolean {
  return Boolean(getHeader(headers, "signature") || getHeader(headers, "signature-input"));
}

export interface VerifyPawapayCallbackArgs {
  method: string;
  url: string;
  headers: HeaderMap;
  rawBody: Buffer;
  publicKeys: Map<string, string>;
  now?: number;
}

/**
 * Verify a PawaPay callback using RFC-9421 HTTP Message Signatures.
 * PawaPay signs with ECDSA P-256 / SHA-256 (DER encoded) under the `sig-pp` label
 * and hashes the body with SHA-512. Other signature labels are ignored.
 */
export function verifyPawapayCallbackSignature(args: VerifyPawapayCallbackArgs): boolean {
  const { method, url, headers, rawBody, publicKeys } = args;
  const now = args.now ?? Date.now();
  if (!Buffer.isBuffer(rawBody)) return false;

  // 1. Body integrity: Content-Digest must be a SHA-512 digest of the exact bytes received.
  const digestHeader = getHeader(headers, "content-digest") || "";
  const digest = /sha-512=:([^:]+):/.exec(digestHeader);
  if (!digest) return false;
  const expectedDigest = crypto.createHash("sha512").update(rawBody).digest("base64");
  if (digest[1] !== expectedDigest) return false;

  // 2. Locate the `sig-pp` signature in the Signature-Input / Signature lists.
  const inputHeader = getHeader(headers, "signature-input") || "";
  const signatureHeader = getHeader(headers, "signature") || "";
  const input = /(?:^|,)\s*sig-pp=(\(([^)]*)\)([^,]*?))(?=\s*(?:,|$))/.exec(inputHeader);
  const signature = /(?:^|,)\s*sig-pp=:([^:]+):/.exec(signatureHeader);
  if (!input || !signature) return false;

  const params = input[1];
  const componentList = input[2];
  const metadata = input[3];
  const components = componentList
    .split(" ")
    .map((name) => name.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);

  const alg = (/;alg="([^"]+)"/.exec(metadata) || [])[1];
  const keyId = (/;keyid="([^"]+)"/.exec(metadata) || [])[1];
  const expires = Number((/;expires=(\d+)/.exec(metadata) || [])[1]);
  if (alg !== "ecdsa-p256-sha256" || !keyId || !Number.isFinite(expires) || expires * 1000 <= now) {
    return false;
  }

  // 3. The signature must cover the request parts that matter.
  const urlMatch = /^https?:\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/.exec(url);
  if (!urlMatch) return false;
  const [, authority, path, query] = urlMatch;
  const required = ["@method", "@authority", "@path", "content-digest"].concat(
    query === undefined ? [] : ["@query"]
  );
  for (const name of required) {
    if (!components.includes(name)) return false;
  }

  // 4. Rebuild the signature base from the components listed in Signature-Input.
  const derived: Record<string, string | undefined> = {
    "@method": method,
    "@authority": authority,
    "@path": path || "/",
    "@query": query ?? "?",
  };
  const lines: string[] = [];
  for (const name of components) {
    const value = name.startsWith("@") ? derived[name] : getHeader(headers, name);
    if (value === undefined) return false;
    lines.push(`"${name}": ${value}`);
  }
  lines.push(`"@signature-params": ${params}`);

  // 5. Verify the DER-encoded ECDSA P-256 signature with the PawaPay public key named by keyid.
  const publicKeyPem = publicKeys.get(keyId);
  if (!publicKeyPem) return false;
  try {
    const publicKey = crypto.createPublicKey(publicKeyPem);
    return crypto.verify(
      "sha256",
      Buffer.from(lines.join("\n")),
      publicKey,
      Buffer.from(signature[1], "base64")
    );
  } catch (err) {
    logger.warn({ err, keyId }, "PawaPay callback signature verification error");
    return false;
  }
}

const PUBLIC_KEY_TTL_MS = 24 * 60 * 60 * 1000;
const PUBLIC_KEY_RETRY_MS = 5 * 60 * 1000;

interface PublicKeyCacheEntry {
  keys: Map<string, string>;
  fetchedAt: number;
  triedAt: number;
  inFlight: Promise<Map<string, string>> | null;
}

const publicKeyCaches: Record<PawapayEnvironment, PublicKeyCacheEntry> = {
  sandbox: { keys: new Map(), fetchedAt: 0, triedAt: 0, inFlight: null },
  production: { keys: new Map(), fetchedAt: 0, triedAt: 0, inFlight: null },
};

function publicKeysUrl(env: PawapayEnvironment): string {
  const base = env === "production" ? "https://api.pawapay.io" : "https://api.sandbox.pawapay.io";
  return `${base}/v2/public-key/http`;
}

async function retrievePublicKeys(env: PawapayEnvironment): Promise<Map<string, string>> {
  const cache = publicKeyCaches[env];
  try {
    const res = await fetch(publicKeysUrl(env), { signal: AbortSignal.timeout(10_000) });
    const data = await res.json();
    if (!res.ok || !Array.isArray(data) || data.length === 0) {
      throw new Error(`HTTP ${res.status}`);
    }
    const keys = new Map<string, string>();
    for (const item of data as Array<{ id?: unknown; key?: unknown }>) {
      if (typeof item.id === "string" && typeof item.key === "string") {
        keys.set(item.id, item.key);
      }
    }
    if (keys.size === 0) throw new Error("Empty public key response");
    cache.keys = keys;
    cache.fetchedAt = Date.now();
  } catch (err) {
    // Keep using previously cached keys if the endpoint is temporarily unavailable.
    logger.warn({ err, env }, "Could not retrieve PawaPay public keys");
  }
  return cache.keys;
}

function extractKeyIdFromHeaders(headers: HeaderMap): string | undefined {
  const inputHeader = getHeader(headers, "signature-input") || "";
  return (/(?:^|,)\s*sig-pp=[^,]*;keyid="([^"]+)"/.exec(inputHeader) || [])[1];
}

async function publicKeysFor(env: PawapayEnvironment, keyId?: string): Promise<Map<string, string>> {
  const cache = publicKeyCaches[env];
  const stale = !cache.fetchedAt || Date.now() - cache.fetchedAt > PUBLIC_KEY_TTL_MS;
  const missingKey = Boolean(keyId && !cache.keys.has(keyId));
  if (
    (stale || missingKey) &&
    !cache.inFlight &&
    Date.now() - cache.triedAt > PUBLIC_KEY_RETRY_MS
  ) {
    cache.triedAt = Date.now();
    cache.inFlight = retrievePublicKeys(env).finally(() => {
      cache.inFlight = null;
    });
  }
  if (cache.inFlight) {
    await cache.inFlight;
  }
  return cache.keys;
}

export function getPawapayCallbackUrl(kind: "deposit" | "payout" | "refund" | "checkout"): string {
  const base = (
    process.env.APP_BASE_URL ||
    (process.env.NODE_ENV === "production" ? "https://atasportslive.com" : "http://localhost:5000")
  ).replace(/\/+$/, "");
  return `${base}/api/wallet/pawapay/callback/${kind}`;
}

/**
 * Verify a PawaPay callback request. Unsigned callbacks are allowed through here
 * (PawaPay only signs callbacks when the feature is enabled in the dashboard),
 * but callers MUST confirm the authoritative status via the PawaPay API before
 * crediting or refunding. Any callback carrying signature headers must verify.
 */
export async function verifyPawapayCallbackRequest(
  req: { method: string; headers: HeaderMap; rawBody?: Buffer },
  kind: "deposit" | "payout" | "refund" | "checkout",
  env: PawapayEnvironment
): Promise<boolean> {
  if (!hasPawapaySignatureHeaders(req.headers)) return true;
  if (!req.rawBody) return false;
  const keyId = extractKeyIdFromHeaders(req.headers);
  const keys = await publicKeysFor(env, keyId);
  return verifyPawapayCallbackSignature({
    method: req.method,
    url: getPawapayCallbackUrl(kind),
    headers: req.headers,
    rawBody: req.rawBody,
    publicKeys: keys,
  });
}
