import { describe, expect, it } from "vitest";

import { normalizePostalCode, normalizeState } from "../domain/address";
import { assertBalanced, availableOf, foldEntries } from "../domain/ledger";
import { formatUsd, parseDollars } from "../domain/money";

describe("money", () => {
  it("parses dollars into cents", () => {
    expect(parseDollars("25")).toBe(2500n);
    expect(parseDollars("25.5")).toBe(2550n);
    expect(parseDollars(" 0.01 ")).toBe(1n);
  });

  it("rejects empty, zero, and extra precision", () => {
    expect(() => parseDollars("")).toThrow();
    expect(() => parseDollars("0")).toThrow();
    expect(() => parseDollars("1.234")).toThrow();
    expect(() => parseDollars("1,000")).toThrow();
  });

  it("formats cents", () => {
    expect(formatUsd(245000n)).toBe("$2,450.00");
    expect(formatUsd(-5n)).toBe("-$0.05");
  });
});

describe("addresses", () => {
  it("accepts a state and ZIP", () => {
    expect(normalizeState("wi")).toBe("WI");
    expect(normalizePostalCode("53703-1234")).toBe("53703-1234");
  });

  it("rejects a made-up state", () => {
    expect(() => normalizeState("ZZ")).toThrow();
  });
});

describe("ledger", () => {
  it("requires a deposit to hit the vault and the member for the same amount", () => {
    expect(() =>
      assertBalanced([
        { glCode: "VAULT", side: "DEBIT", amountCents: 100n },
        { accountId: "checking", side: "CREDIT", amountCents: 100n },
      ]),
    ).not.toThrow();
    expect(() =>
      assertBalanced([
        { glCode: "VAULT", side: "DEBIT", amountCents: 100n },
        { accountId: "checking", side: "CREDIT", amountCents: 90n },
      ]),
    ).toThrow(/match/);
  });

  it("rejects malformed legs", () => {
    expect(() => assertBalanced([{ glCode: "VAULT", side: "DEBIT", amountCents: 1n }])).toThrow(
      /at least two/,
    );
    expect(() =>
      assertBalanced([
        { glCode: "VAULT", side: "DEBIT", amountCents: 0n },
        { accountId: "a", side: "CREDIT", amountCents: 0n },
      ]),
    ).toThrow(/positive/);
    expect(() =>
      assertBalanced([
        { accountId: "a", glCode: "VAULT", side: "DEBIT", amountCents: 1n },
        { accountId: "b", side: "CREDIT", amountCents: 1n },
      ]),
    ).toThrow(/both/);
    expect(() =>
      assertBalanced([
        { side: "DEBIT", amountCents: 1n },
        { accountId: "b", side: "CREDIT", amountCents: 1n },
      ]),
    ).toThrow(/member account or the vault/);
    expect(() =>
      assertBalanced([
        { glCode: "VAULT", bucketId: "x", side: "DEBIT", amountCents: 1n },
        { accountId: "b", side: "CREDIT", amountCents: 1n },
      ]),
    ).toThrow(/bucket entry must name its account/);
  });

  it("folds entries into a balance and what is set aside", () => {
    const folded = foldEntries([
      { bucketId: null, side: "CREDIT", amountCents: 10_000n },
      { bucketId: null, side: "DEBIT", amountCents: 3_000n },
      { bucketId: "emergency", side: "CREDIT", amountCents: 3_000n },
      { bucketId: null, side: "DEBIT", amountCents: 500n },
    ]);
    expect(folded).toEqual({ balance: 9_500n, allocated: 3_000n });
    expect(availableOf(folded)).toBe(6_500n);
  });
});
