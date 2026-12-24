import "./testEnv";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  hasPawapaySignatureHeaders,
  verifyPawapayCallbackSignature,
} from "./pawapayCallbacks";

const CALLBACK_URL = "https://atasportslive.com/api/wallet/pawapay/callback/checkout";

function sha512Digest(body: Buffer): string {
  return `sha-512=:${crypto.createHash("sha512").update(body).digest("base64")}:`;
}

function signCallback(opts: {
  body: Buffer;
  url?: string;
  label?: string;
  keyId?: string;
  createdAt?: number;
  expiresAt?: number;
  components?: string[];
}) {
  const url = new URL(opts.url ?? CALLBACK_URL);
  const createdAt = opts.createdAt ?? Math.floor(Date.now() / 1000);
  const expiresAt = opts.expiresAt ?? createdAt + 60;
  const label = opts.label ?? "sig-pp";
  const keyId = opts.keyId ?? "TEST_KEY";
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "content-digest": sha512Digest(opts.body),
    "signature-date": new Date(createdAt * 1000).toISOString(),
  };
  const components = opts.components ?? [
    "@method",
    "@authority",
    "@path",
    "signature-date",
    "content-digest",
    "content-type",
  ];
  const params =
    `(${components.map((c) => `"${c}"`).join(" ")})` +
    `;alg="ecdsa-p256-sha256";keyid="${keyId}";created=${createdAt};expires=${expiresAt}`;
  const lines = components.map((name) => {
    if (name === "@method") return `"@method": POST`;
    if (name === "@authority") return `"@authority": ${url.host}`;
    if (name === "@path") return `"@path": ${url.pathname}`;
    if (name === "@query") return `"@query": ${url.search}`;
    return `"${name}": ${headers[name]}`;
  });
  lines.push(`"@signature-params": ${params}`);
  const sig = crypto.sign("sha256", Buffer.from(lines.join("\n")), privateKey);
  headers["signature-input"] = `${label}=${params}`;
  headers["signature"] = `${label}=:${sig.toString("base64")}:`;
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { headers, publicKeys: new Map([[keyId, publicKeyPem]]), createdAt, expiresAt };
}

describe("verifyPawapayCallbackSignature", () => {
  it("accepts a valid sig-pp callback signature", () => {
    const body = Buffer.from(JSON.stringify({ checkoutId: "abc", status: "COMPLETED" }));
    const { headers, publicKeys, createdAt } = signCallback({ body });

    const ok = verifyPawapayCallbackSignature({
      method: "POST",
      url: CALLBACK_URL,
      headers,
      rawBody: body,
      publicKeys,
      now: createdAt * 1000,
    });
    assert.equal(ok, true);
  });

  it("rejects a tampered body", () => {
    const body = Buffer.from(JSON.stringify({ checkoutId: "abc", status: "WAITING_PAYMENT" }));
    const { headers, publicKeys, createdAt } = signCallback({ body });
    const tampered = Buffer.from(JSON.stringify({ checkoutId: "abc", status: "COMPLETED" }));

    const ok = verifyPawapayCallbackSignature({
      method: "POST",
      url: CALLBACK_URL,
      headers,
      rawBody: tampered,
      publicKeys,
      now: createdAt * 1000,
    });
    assert.equal(ok, false);
  });

  it("rejects an expired signature", () => {
    const body = Buffer.from("{}");
    const { headers, publicKeys, expiresAt } = signCallback({ body });

    const ok = verifyPawapayCallbackSignature({
      method: "POST",
      url: CALLBACK_URL,
      headers,
      rawBody: body,
      publicKeys,
      now: (expiresAt + 1) * 1000,
    });
    assert.equal(ok, false);
  });

  it("rejects a signature that does not cover content-digest", () => {
    const body = Buffer.from("{}");
    const { headers, publicKeys, createdAt } = signCallback({
      body,
      components: ["@method", "@authority", "@path", "content-type"],
    });

    const ok = verifyPawapayCallbackSignature({
      method: "POST",
      url: CALLBACK_URL,
      headers,
      rawBody: body,
      publicKeys,
      now: createdAt * 1000,
    });
    assert.equal(ok, false);
  });

  it("rejects an unsupported algorithm", () => {
    const body = Buffer.from("{}");
    const { headers, publicKeys, createdAt } = signCallback({ body });
    headers["signature-input"] = headers["signature-input"].replace(
      'ecdsa-p256-sha256',
      "rsa-v1_5-sha256"
    );

    const ok = verifyPawapayCallbackSignature({
      method: "POST",
      url: CALLBACK_URL,
      headers,
      rawBody: body,
      publicKeys,
      now: createdAt * 1000,
    });
    assert.equal(ok, false);
  });

  it("uses only the sig-pp entry when other signatures are present", () => {
    const body = Buffer.from("{}");
    const { headers, publicKeys, createdAt } = signCallback({ body });
    headers["signature-input"] =
      'sig-other=("@method");alg="ml-dsa-65";keyid="OTHER";created=1;expires=1, ' +
      headers["signature-input"];
    headers["signature"] = `sig-other=:AAAA:, ${headers["signature"]}`;

    const ok = verifyPawapayCallbackSignature({
      method: "POST",
      url: CALLBACK_URL,
      headers,
      rawBody: body,
      publicKeys,
      now: createdAt * 1000,
    });
    assert.equal(ok, true);
  });

  it("verifies PawaPay's documented callback test vector", () => {
    const body = Buffer.from(
      '{\n' +
        '  "amount" : "15",\n' +
        '  "country" : "ZMB",\n' +
        '  "created" : "2024-05-02T16:45:21Z",\n' +
        '  "currency" : "ZMW",\n' +
        '  "customerMessage" : "Signed deposit",\n' +
        '  "depositId" : "4985d482-454d-4ebc-abc9-ad525eef21b6",\n' +
        '  "payer" : {\n' +
        '    "accountDetails" : {\n' +
        '      "phoneNumber" : "260763456789",\n' +
        '      "provider" : "MTN_MOMO_ZMB"\n' +
        '    },\n' +
        '    "type" : "MMO"\n' +
        '  },\n' +
        '  "providerTransactionId" : "ABC123",\n' +
        '  "status" : "COMPLETED"\n' +
        '}'
    );
    const publicKey = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAECiqUepzmYGW8ES6M3I0vAeNOoUlz
wKHpI8e/zbmwVmEbAKtdEmkM79RHIQi6swBp7lXG3Est7n/G4KUIP1CS/w==
-----END PUBLIC KEY-----`;
    const headers = {
      "content-type": "application/json",
      "content-digest":
        "sha-512=:vSt4QyL3cS3F2wVDJqE1UdxWqBD6qF3kL30ASnmkfLqaKtfO/cBx2IZ/4bzAFxlu95C6IbNtD6irWDEKQ0RNXw==:",
      "signature-date": "2024-05-02T16:45:51.131905012Z",
      signature:
        "sig-pp=:MEQCIGHhbTIStsNIgEXDnHT6Y3eg8VJpTTeLBSTQeVObOp/UAiBvhKXP39q+gXaGB0bYGz7KacOtG8mWyaZXgYOk5gfq6w==:",
      "signature-input":
        'sig-pp=("@method" "@authority" "@path" "signature-date" "content-digest" "content-type");alg="ecdsa-p256-sha256";keyid="HTTP_EC_P256_KEY:1";created=1714668351;expires=1714668411',
    };

    const ok = verifyPawapayCallbackSignature({
      method: "POST",
      url: "https://example.com/callback",
      headers,
      rawBody: body,
      publicKeys: new Map([["HTTP_EC_P256_KEY:1", publicKey]]),
      now: 1714668360 * 1000,
    });
    assert.equal(ok, true);
  });
});

describe("hasPawapaySignatureHeaders", () => {
  it("returns false for unsigned callbacks", () => {
    assert.equal(hasPawapaySignatureHeaders({ "content-type": "application/json" }), false);
  });

  it("returns true when signature headers are present", () => {
    assert.equal(
      hasPawapaySignatureHeaders({
        signature: "sig-pp=:abc:",
        "signature-input": "sig-pp=(...)",
      }),
      true
    );
  });
});
