import "./testEnv";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildCheckoutRequestBody,
  countryCodeForProvider,
  countryForCurrency,
  currencyForProvider,
  exchangeRateForCurrency,
  parseCurrencyRates,
  providerForMethodAndAccount,
  resolveCurrencyForProvider,
  toLocalAmount,
  toMsisdn,
  type PawapayConfig,
} from "./pawapay";

const config: PawapayConfig = {
  apiToken: "test-token",
  environment: "sandbox",
  currency: "UGX",
  exchangeRate: 3700,
  currencyRates: { KES: 130, TZS: 2600 },
};

describe("countryForCurrency", () => {
  it("maps UGX to Uganda", () => {
    assert.equal(countryForCurrency("UGX"), "UGA");
    assert.equal(countryForCurrency("ugx"), "UGA");
  });

  it("maps other supported currencies to their country", () => {
    assert.equal(countryForCurrency("KES"), "KEN");
    assert.equal(countryForCurrency("TZS"), "TZA");
    assert.equal(countryForCurrency("ZMW"), "ZMB");
    assert.equal(countryForCurrency("GHS"), "GHA");
  });

  it("falls back to Uganda for unknown currencies", () => {
    assert.equal(countryForCurrency("XYZ"), "UGA");
  });
});

describe("toLocalAmount", () => {
  it("converts USD to local currency using the configured rate", () => {
    assert.equal(toLocalAmount(10, config), "37000");
    assert.equal(toLocalAmount(1.5, config), "5550");
  });
});

describe("countryCodeForProvider", () => {
  it("maps provider suffixes to international dial codes", () => {
    assert.equal(countryCodeForProvider("MTN_MOMO_UGA"), "256");
    assert.equal(countryCodeForProvider("MPESA_KEN"), "254");
    assert.equal(countryCodeForProvider("AIRTEL_TZA"), "255");
    assert.equal(countryCodeForProvider("ORANGE_SEN"), "221");
    assert.equal(countryCodeForProvider("ORANGE_MLI"), "223");
  });

  it("falls back to Uganda for unknown providers", () => {
    assert.equal(countryCodeForProvider("UNKNOWN"), "256");
  });
});

describe("toMsisdn", () => {
  it("normalizes local numbers using the selected country code", () => {
    assert.equal(toMsisdn("0712345678", "254"), "254712345678");
    assert.equal(toMsisdn("771234567", "256"), "256771234567");
    assert.equal(toMsisdn("0771234567", "256"), "256771234567");
  });

  it("preserves international numbers and strips a trunk zero after the code", () => {
    assert.equal(toMsisdn("+254712345678", "254"), "254712345678");
    assert.equal(toMsisdn("00254712345678", "254"), "254712345678");
    assert.equal(toMsisdn("2540712345678", "254"), "254712345678");
  });
});

describe("multi-country currency resolution", () => {
  it("maps providers to their local currency", () => {
    assert.equal(currencyForProvider("MTN_MOMO_UGA"), "UGX");
    assert.equal(currencyForProvider("MPESA_KEN"), "KES");
    assert.equal(currencyForProvider("VODACOM_TZA"), "TZS");
    assert.equal(currencyForProvider("MTN_MOMO_RWA"), "RWF");
    assert.equal(currencyForProvider("MTN_MOMO_ZMB"), "ZMW");
    assert.equal(currencyForProvider("MTN_MOMO_GHA"), "GHS");
    assert.equal(currencyForProvider("MPESA_MOZ"), "MZN");
    assert.equal(currencyForProvider("ORANGE_SEN"), "XOF");
    assert.equal(currencyForProvider("ORANGE_COD"), "CDF");
  });

  it("resolves provider currency + rate (configured, default, built-in)", () => {
    assert.deepEqual(resolveCurrencyForProvider(config, "MPESA_KEN"), {
      provider: "MPESA_KEN", country: "KEN", currency: "KES", exchangeRate: 130,
    });
    assert.deepEqual(resolveCurrencyForProvider(config, "MTN_MOMO_UGA"), {
      provider: "MTN_MOMO_UGA", country: "UGA", currency: "UGX", exchangeRate: 3700,
    });
    // RWF has no admin rate in this config → built-in default applies.
    assert.equal(resolveCurrencyForProvider(config, "MTN_MOMO_RWA")?.currency, "RWF");
    assert.ok((resolveCurrencyForProvider(config, "MTN_MOMO_RWA")?.exchangeRate ?? 0) > 0);
    assert.equal(exchangeRateForCurrency(config, "KES"), 130);
  });

  it("parses currency-rate JSON settings defensively", () => {
    assert.deepEqual(parseCurrencyRates('{"kes":129.5,"UGX":3700,"BAD":-1}'), { KES: 129.5, UGX: 3700 });
    assert.deepEqual(parseCurrencyRates("not json"), {});
    assert.deepEqual(parseCurrencyRates(null), {});
  });

  it("infers saved payout provider from dial code", () => {
    assert.equal(providerForMethodAndAccount("mtn_momo", "+254712345678"), "MPESA_KEN");
    assert.equal(providerForMethodAndAccount("mtn_momo", "0771234567"), "MTN_MOMO_UGA");
    assert.equal(providerForMethodAndAccount("airtel_money", "255700000000"), "AIRTEL_TZA");
  });
});

describe("buildCheckoutRequestBody", () => {
  it("builds a fixed-amount hosted checkout request for the configured currency", () => {
    const body = buildCheckoutRequestBody(config, {
      checkoutId: "11111111-1111-4111-8111-111111111111",
      amountUsd: 10,
      returnUrl: "https://atasportslive.com/wallet?payment=pending&gateway=pawapay&ref=11111111-1111-4111-8111-111111111111",
    });

    assert.deepEqual(body, {
      checkoutId: "11111111-1111-4111-8111-111111111111",
      returnUrl:
        "https://atasportslive.com/wallet?payment=pending&gateway=pawapay&ref=11111111-1111-4111-8111-111111111111",
      returnMethod: "INSTANT",
      countries: ["UGA"],
      amounts: [{ country: "UGA", currency: "UGX", amount: "37000" }],
      clientReferenceId: "11111111-1111-4111-8111-111111111111",
      reason: { en: "ATA Sports Live wallet deposit" },
      metadata: [{ orderId: "11111111-1111-4111-8111-111111111111" }],
    });
  });

  it("uses an explicit client reference id when supplied", () => {
    const body = buildCheckoutRequestBody(config, {
      checkoutId: "abc",
      amountUsd: 1,
      returnUrl: "https://example.com/wallet",
      clientReferenceId: "DEP-123",
    });
    assert.equal(body.clientReferenceId, "DEP-123");
    assert.deepEqual(body.metadata, [{ orderId: "DEP-123" }]);
  });
});
