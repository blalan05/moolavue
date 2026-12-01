import { query } from "@solidjs/router";
import { redirect } from "@solidjs/web";

import { formatStamp } from "../domain/format";
import { productLabel, staffRoleLabel, txKindLabel } from "../domain/labels";
import { loadViewer, reportScopeFor } from "../server/access";
import {
  ACTIVITY_DAYS,
  activityByDay,
  activityByPoster,
  depositsByBranch,
  inactiveAccounts,
  largestAccounts,
  ledgerCheck,
  vaultByBranch,
} from "../server/reports";

const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export const getReports = query(async () => {
  "use server";
  // Redirect rather than throw: a teller who follows a link here lands on
  // the staff desk before the page renders, not on an error.
  const viewer = await loadViewer();
  if (!viewer) return redirect("/sign-in");
  const reportScope = reportScopeFor(viewer.staff);
  if (!viewer.staff || !reportScope) return redirect(viewer.staff ? "/staff" : "/");
  const scope = { branchId: reportScope.branchId };
  const [deposits, vault, byDay, byPoster, largest, inactive, check] = await Promise.all([
    depositsByBranch(scope),
    vaultByBranch(scope),
    activityByDay(scope),
    activityByPoster(scope),
    largestAccounts(scope),
    inactiveAccounts(scope),
    ledgerCheck(scope),
  ]);

  const account = (row: (typeof largest)[number]) => ({
    id: row.id,
    number: row.number,
    name: row.nickname ?? productLabel(row.product),
    product: productLabel(row.product),
    status: row.status,
    branchName: row.branchName,
    owners: row.owners,
    balance: row.balance.toString(),
  });

  return {
    scopeLabel: reportScope.label,
    viewerRole: staffRoleLabel(viewer.staff.role),
    activityDays: ACTIVITY_DAYS,
    deposits: {
      rows: deposits.map((row) => ({
        key: `${row.branchId}:${row.product}`,
        branchName: row.branchName,
        product: productLabel(row.product),
        accounts: row.accounts,
        balance: row.balance.toString(),
      })),
      total: deposits.reduce((sum, row) => sum + row.balance, 0n).toString(),
      accounts: deposits.reduce((sum, row) => sum + row.accounts, 0),
    },
    vault: vault.map((row) => ({
      branchId: row.branchId,
      branchName: row.branchName,
      cashIn: row.cashIn.toString(),
      cashOut: row.cashOut.toString(),
      position: row.position.toString(),
    })),
    activity: {
      byDay: byDay.map((row) => ({
        key: `${row.day}:${row.kind}`,
        day: DAY.format(new Date(`${row.day}T00:00:00Z`)),
        kind: txKindLabel(row.kind),
        count: row.count,
        amount: row.amount.toString(),
      })),
      byPoster: byPoster.map((row) => ({
        userId: row.userId,
        name: row.name,
        role: row.role ? staffRoleLabel(row.role) : "Member",
        count: row.count,
        amount: row.amount.toString(),
      })),
    },
    largest: largest.map(account),
    inactive: inactive.map(account),
    check: {
      entries: check.entries,
      debits: check.debits.toString(),
      credits: check.credits.toString(),
      balanced:
        check.debits === check.credits &&
        check.unbalanced.length === 0 &&
        check.overdrawn.length === 0 &&
        check.negativeBuckets.length === 0,
      unbalanced: check.unbalanced.map((row) => ({
        id: row.id,
        when: formatStamp(row.postedAt),
        kind: txKindLabel(row.kind),
        memo: row.memo,
        debits: row.debits.toString(),
        credits: row.credits.toString(),
      })),
      overdrawn: check.overdrawn.map(account),
      negativeBuckets: check.negativeBuckets.map((row) => ({
        id: row.id,
        name: row.name,
        accountNumber: row.accountNumber,
        balance: row.balance.toString(),
      })),
    },
  };
}, "reports");
