import "server-only";
import { markSafeError } from "@solidjs/web";

import { productLabel, txKindLabel } from "../domain/labels";
import { prisma } from "./prisma";

const POSTED = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "America/Chicago",
});

function decimal(cents: bigint) {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  return `${negative ? "-" : ""}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, "0")}`;
}

// Quotes every field, and defuses text that a spreadsheet would run as a
// formula.
function csvField(value: string, text = false) {
  const safe = text && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

// One posting per transaction and account, oldest first, with the account's
// balance after it. Legs of one transaction on the same account are summed.
export async function postingsFor(accountIds: string[]) {
  const entries = await prisma.ledgerEntry.findMany({
    where: { accountId: { in: accountIds } },
    select: {
      accountId: true,
      side: true,
      amountCents: true,
      transaction: { select: { id: true, postedAt: true, kind: true, memo: true } },
    },
    orderBy: [{ transaction: { postedAt: "asc" } }, { transactionId: "asc" }, { accountId: "asc" }],
  });
  const postings: {
    key: string;
    accountId: string;
    amount: bigint;
    balance: bigint;
    tx: (typeof entries)[number]["transaction"];
  }[] = [];
  for (const entry of entries) {
    const accountId = entry.accountId!;
    const key = `${entry.transaction.id}:${accountId}`;
    const signed = entry.side === "CREDIT" ? entry.amountCents : -entry.amountCents;
    const last = postings.at(-1);
    if (last?.key === key) last.amount += signed;
    else postings.push({ key, accountId, amount: signed, balance: 0n, tx: entry.transaction });
  }
  const running = new Map<string, bigint>();
  for (const posting of postings) {
    posting.balance = (running.get(posting.accountId) ?? 0n) + posting.amount;
    running.set(posting.accountId, posting.balance);
  }
  return postings;
}

/** A CSV of every posting on accounts the caller has already checked access to. */
export async function csvForAccounts(accounts: { id: string; number: string; product: "CHECKING" | "SAVINGS" }[]) {
  if (accounts.length === 0) throw markSafeError(new Error("Choose at least one account."));
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const rows: string[] = [
    ["Posted (Central)", "Account", "Product", "Kind", "Memo", "Amount", "Balance"].map((h) => csvField(h)).join(","),
  ];
  for (const posting of await postingsFor([...byId.keys()])) {
    const account = byId.get(posting.accountId)!;
    rows.push(
      [
        csvField(POSTED.format(posting.tx.postedAt).replace(",", "")),
        csvField(account.number),
        csvField(productLabel(account.product)),
        csvField(txKindLabel(posting.tx.kind)),
        csvField(posting.tx.memo, true),
        csvField(decimal(posting.amount)),
        csvField(decimal(posting.balance)),
      ].join(","),
    );
  }
  return `${rows.join("\r\n")}\r\n`;
}
