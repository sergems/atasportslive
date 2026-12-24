import "./testEnv";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getCompletedCheckoutAttempt,
  verifyProviderAmount,
} from "./pawapaySettlement";
import type { CheckoutData } from "./pawapay";

describe("getCompletedCheckoutAttempt", () => {
  it("returns the current deposit attempt when it completed", () => {
    const attempt = {
      depositId: "d1",
      status: "COMPLETED" as const,
      amount: "37000",
      currency: "UGX",
    };
    const checkout: CheckoutData = {
      checkoutId: "c1",
      status: "COMPLETED",
      deposit: attempt,
    };
    assert.equal(getCompletedCheckoutAttempt(checkout), attempt);
  });

  it("falls back to depositsHistory when the latest attempt is not completed", () => {
    const completed = {
      depositId: "d1",
      status: "COMPLETED" as const,
      amount: "37000",
      currency: "UGX",
    };
    const checkout: CheckoutData = {
      checkoutId: "c1",
      status: "COMPLETED",
      deposit: { depositId: "d2", status: "FAILED" },
      depositsHistory: [completed, { depositId: "d2", status: "FAILED" }],
    };
    assert.equal(getCompletedCheckoutAttempt(checkout), completed);
  });

  it("returns undefined when no attempt completed", () => {
    const checkout: CheckoutData = {
      checkoutId: "c1",
      status: "PROCESSING",
      deposit: { depositId: "d1", status: "PROCESSING" },
    };
    assert.equal(getCompletedCheckoutAttempt(checkout), undefined);
  });
});

describe("verifyProviderAmount", () => {
  it("accepts matching currency and amount", () => {
    assert.equal(
      verifyProviderAmount(
        { currency: "UGX", localAmount: "37000" },
        { currency: "ugx", localAmount: "37000.00" }
      ),
      true
    );
  });

  it("rejects a currency mismatch", () => {
    assert.equal(
      verifyProviderAmount(
        { currency: "UGX", localAmount: "37000" },
        { currency: "KES", localAmount: "37000" }
      ),
      false
    );
  });

  it("rejects an amount mismatch", () => {
    assert.equal(
      verifyProviderAmount(
        { currency: "UGX", localAmount: "37000" },
        { currency: "UGX", localAmount: "37001" }
      ),
      false
    );
  });

  it("does not reject when either side is unknown", () => {
    assert.equal(verifyProviderAmount({}, { currency: "UGX", localAmount: "100" }), true);
    assert.equal(verifyProviderAmount({ currency: "UGX" }, {}), true);
  });
});
