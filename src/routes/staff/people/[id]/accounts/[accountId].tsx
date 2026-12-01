import { Title } from "@solidjs/meta";
import { type RouteDefinition, type RouteProps } from "@solidjs/router";
import { For, Show, createMemo } from "solid-js";

import { AccountMenu, useMemberDesk } from "../../../../../components/MemberDesk";
import { formatUsd } from "../../../../../domain/money";
import { getStaffAccount } from "../../../../../lib/staff";

export const route = {
  preload: ({ params }) => void getStaffAccount(params.id!, params.accountId!),
} satisfies RouteDefinition;

export default function StaffAccount(props: RouteProps<"/staff/people/:id/accounts/:accountId">) {
  const desk = useMemberDesk();
  const account = createMemo(() => getStaffAccount(props.params.id, props.params.accountId));
  const summary = createMemo(() => desk.person().accounts.find((item) => item.id === props.params.accountId));
  const name = () => account().nickname ?? account().product;

  return (
    <>
      <Title>
        {name()} · {desk.person().name} - Staff desk
      </Title>
      <p class="back">
        <a href={`/staff/people/${desk.person().id}`}>All of {desk.person().name}'s accounts</a>
      </p>
      <section class={{ card: true, "account-head": true, frozen: account().status === "FROZEN" }}>
        <div class="account-row">
          <div class="account-main">
            <p class="eyebrow">
              {account().product} · {account().role} · {account().status}
            </p>
            <h2>{name()}</h2>
          </div>
          <dl class="balances">
            <div>
              <dt>Current balance</dt>
              <dd class="money">{formatUsd(account().balance)}</dd>
            </div>
            <div>
              <dt>Available</dt>
              <dd class="money">{formatUsd(account().available)}</dd>
            </div>
          </dl>
          <Show when={summary()}>{(item) => <AccountMenu account={item()} />}</Show>
        </div>
        <dl class="facts">
          <div>
            <dt>Account number</dt>
            <dd>{account().number}</dd>
          </div>
          <div>
            <dt>Branch</dt>
            <dd>{account().branch}</dd>
          </div>
          <div>
            <dt>Opened</dt>
            <dd>{account().openedOn}</dd>
          </div>
          <div>
            <dt>Owners</dt>
            <dd>
              <For each={account().owners}>
                {(owner, index) => (
                  <>
                    {index() > 0 ? ", " : ""}
                    <a href={`/staff/people/${owner.personId}`}>{owner.name}</a> ({owner.role})
                  </>
                )}
              </For>
            </dd>
          </div>
        </dl>
      </section>

      <h2>Activity</h2>
      <Show when={account().postings.length > 0} fallback={<p class="muted">No activity yet.</p>}>
        <Show when={account().total > account().postings.length}>
          <p class="muted">
            Showing the latest {account().postings.length} of {account().total}. Export transactions for the full history.
          </p>
        </Show>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>What</th>
              <th>Memo</th>
              <th class="num">Amount</th>
              <th class="num">Balance</th>
            </tr>
          </thead>
          <tbody>
            <For each={account().postings}>
              {(posting) => (
                <tr>
                  <td>{posting.when}</td>
                  <td>{posting.kind}</td>
                  <td>{posting.memo}</td>
                  <td class={["num", BigInt(posting.amount) < 0n ? "out" : "in"]}>
                    {BigInt(posting.amount) < 0n ? "−" : ""}
                    {formatUsd(posting.amount.replace("-", ""))}
                  </td>
                  <td class="num">{formatUsd(posting.balance)}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
    </>
  );
}
