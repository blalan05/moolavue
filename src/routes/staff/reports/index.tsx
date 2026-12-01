import { Title } from "@solidjs/meta";
import type { RouteDefinition } from "@solidjs/router";
import { For, Show, createMemo } from "solid-js";

import { formatUsd } from "../../../domain/money";
import { getReports } from "../../../lib/reports";

export const route = {
  preload: () => void getReports(),
} satisfies RouteDefinition;

export default function Reports() {
  const data = createMemo(() => getReports());

  return <Show when={data()}>{(report) => <ReportsPage report={report()} />}</Show>;
}

function ReportsPage(props: { report: NonNullable<Awaited<ReturnType<typeof getReports>>> }) {
  const report = () => props.report;

  return (
    <main class="wrap">
      <Title>Reports - Staff desk</Title>
      <p class="eyebrow">
        <a href="/staff">Staff desk</a> · {report().viewerRole} · {report().scopeLabel}
      </p>
      <h1>Reports</h1>

      <h2>Deposits</h2>
      <p class="muted">What the bank owes members: the ledger balance of every account, including money set aside in buckets.</p>
      <div class="facts">
        <div>
          <dt>Total deposits</dt>
          <dd class="money">{formatUsd(report().deposits.total)}</dd>
        </div>
        <div>
          <dt>Accounts</dt>
          <dd class="money">{report().deposits.accounts}</dd>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Branch</th>
            <th>Product</th>
            <th>Accounts</th>
            <th>Balance</th>
          </tr>
        </thead>
        <tbody>
          <For each={report().deposits.rows}>
            {(row) => (
              <tr>
                <td>{row.branchName}</td>
                <td>{row.product}</td>
                <td>{row.accounts}</td>
                <td>{formatUsd(row.balance)}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>

      <h2>Vault cash</h2>
      <p class="muted">
        Cash deposits and opening deposits debit the vault; cash withdrawals credit it. The position is what the
        ledger says the vault should hold, so it is the number to count the drawer against.
      </p>
      <table>
        <thead>
          <tr>
            <th>Branch</th>
            <th>Cash in</th>
            <th>Cash out</th>
            <th>Position</th>
          </tr>
        </thead>
        <tbody>
          <For each={report().vault}>
            {(row) => (
              <tr>
                <td>{row.branchName}</td>
                <td class="in">{formatUsd(row.cashIn)}</td>
                <td class="out">{formatUsd(row.cashOut)}</td>
                <td>{formatUsd(row.position)}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>

      <h2>Activity, last {report().activityDays} days</h2>
      <Show
        when={report().activity.byDay.length > 0}
        fallback={<p class="muted">No transactions in the last {report().activityDays} days.</p>}
      >
        <table>
          <thead>
            <tr>
              <th>Day</th>
              <th>Kind</th>
              <th>Count</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            <For each={report().activity.byDay}>
              {(row) => (
                <tr>
                  <td>{row.day}</td>
                  <td>{row.kind}</td>
                  <td>{row.count}</td>
                  <td>{formatUsd(row.amount)}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
        <h3>By who posted it</h3>
        <table>
          <thead>
            <tr>
              <th>Posted by</th>
              <th>Role</th>
              <th>Count</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            <For each={report().activity.byPoster}>
              {(row) => (
                <tr>
                  <td>{row.name}</td>
                  <td>{row.role}</td>
                  <td>{row.count}</td>
                  <td>{formatUsd(row.amount)}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>

      <h2>Largest open accounts</h2>
      <AccountTable rows={report().largest} empty="No open accounts." />

      <h2>Frozen and closed accounts</h2>
      <AccountTable rows={report().inactive} empty="Every account is open." />

      <h2>Ledger check</h2>
      <p class={report().check.balanced ? "in" : "out"}>
        {report().check.balanced
          ? "The ledger balances. Every transaction's debits equal its credits, and no account or bucket is below zero."
          : "The ledger has problems. See the findings below."}
      </p>
      <div class="facts">
        <div>
          <dt>Entries</dt>
          <dd>{report().check.entries}</dd>
        </div>
        <div>
          <dt>Total debits</dt>
          <dd>{formatUsd(report().check.debits)}</dd>
        </div>
        <div>
          <dt>Total credits</dt>
          <dd>{formatUsd(report().check.credits)}</dd>
        </div>
      </div>
      <Show when={report().check.unbalanced.length > 0}>
        <h3>Transactions whose debits and credits differ</h3>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Kind</th>
              <th>Memo</th>
              <th>Debits</th>
              <th>Credits</th>
            </tr>
          </thead>
          <tbody>
            <For each={report().check.unbalanced}>
              {(row) => (
                <tr>
                  <td>{row.when}</td>
                  <td>{row.kind}</td>
                  <td>{row.memo}</td>
                  <td>{formatUsd(row.debits)}</td>
                  <td>{formatUsd(row.credits)}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
      <Show when={report().check.overdrawn.length > 0}>
        <h3>Accounts below zero</h3>
        <AccountTable rows={report().check.overdrawn} empty="" />
      </Show>
      <Show when={report().check.negativeBuckets.length > 0}>
        <h3>Buckets below zero</h3>
        <ul class="plain">
          <For each={report().check.negativeBuckets}>
            {(bucket) => (
              <li>
                {bucket.accountNumber} · {bucket.name} · {formatUsd(bucket.balance)}
              </li>
            )}
          </For>
        </ul>
      </Show>
    </main>
  );
}

function AccountTable(props: {
  rows: {
    id: string;
    number: string;
    name: string;
    status: string;
    branchName: string;
    owners: string;
    balance: string;
  }[];
  empty: string;
}) {
  return (
    <Show when={props.rows.length > 0} fallback={<p class="muted">{props.empty}</p>}>
      <table>
        <thead>
          <tr>
            <th>Account</th>
            <th>Owners</th>
            <th>Branch</th>
            <th>Status</th>
            <th>Balance</th>
          </tr>
        </thead>
        <tbody>
          <For each={props.rows}>
            {(row) => (
              <tr>
                <td>
                  {row.name}
                  <br />
                  <span class="muted">{row.number}</span>
                </td>
                <td>{row.owners}</td>
                <td>{row.branchName}</td>
                <td>{row.status}</td>
                <td>{formatUsd(row.balance)}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </Show>
  );
}
