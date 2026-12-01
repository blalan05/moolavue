import { Title } from "@solidjs/meta";
import { type RouteDefinition, type RouteProps } from "@solidjs/router";
import { For, Show, createMemo, createSignal } from "solid-js";

import { BankForm } from "../../../components/BankForm";
import { formatUsd } from "../../../domain/money";
import { getAccount, moveBucket, transferFunds } from "../../../lib/member";

export const route = {
  preload: ({ params }) => void getAccount(params.id!),
} satisfies RouteDefinition;

export default function AccountPage(props: RouteProps<"/app/accounts/:id">) {
  const account = createMemo(() => getAccount(props.params.id));
  const [transferNote, setTransferNote] = createSignal("");

  return (
    <main class="wrap">
      <Title>{account().nickname ?? account().productLabel} - MoolaVue Bank</Title>
      <p class="eyebrow">
        <a href="/app">Accounts</a> · {account().organization ? `${account().organization} · ` : ""}
        {account().productLabel} · {account().role}
      </p>
      <h1>{account().nickname ?? account().productLabel}</h1>
      <p class="money">{formatUsd(account().balance)}</p>
      <p class="muted">
        {account().number} · {account().branchName} · Available {formatUsd(account().available)}
      </p>
      <p class="muted">
        Money in a bucket stays set aside. Available is what a withdrawal or transfer can use.
      </p>

      <h2>Owners</h2>
      <ul class="plain">
        <For each={account().owners} keyed={(owner) => owner.id}>
          {(owner) => (
            <li>
              {owner().name} · {owner().role}
            </li>
          )}
        </For>
      </ul>

      <Show when={account().product === "SAVINGS"}>
        <h2>Buckets</h2>
        <ul class="plain">
          <li>Available · {formatUsd(account().available)}</li>
          <For each={account().buckets} keyed={(bucket) => bucket.id}>
            {(bucket) => (
              <li>
                {bucket().name} · {formatUsd(bucket().balance)}
              </li>
            )}
          </For>
        </ul>
        <Show when={account().canMove && account().buckets.length > 0}>
          <BankForm action={moveBucket.with(account().id)} submitLabel="Move">
            <div class="row">
              <label>
                From
                <select name="fromBucketId">
                  <option value="available">Available</option>
                  <For each={account().buckets} keyed={(bucket) => bucket.id}>
                    {(bucket) => <option value={bucket().id}>{bucket().name}</option>}
                  </For>
                </select>
              </label>
              <label>
                To
                <select name="toBucketId">
                  <For each={account().buckets} keyed={(bucket) => bucket.id}>
                    {(bucket) => <option value={bucket().id}>{bucket().name}</option>}
                  </For>
                  <option value="available">Available</option>
                </select>
              </label>
              <label>
                Amount
                <input name="amount" inputmode="decimal" placeholder="25.00" required />
              </label>
            </div>
            <label>
              Memo
              <input name="memo" required maxlength={140} />
            </label>
          </BankForm>
        </Show>
      </Show>

      <Show when={account().canMove && account().targets.length > 0}>
        <h2>Transfer</h2>
        <Show when={transferNote()}>
          <p class="notice">{transferNote()}</p>
        </Show>
        <BankForm
          action={transferFunds.with(account().id)}
          submitLabel="Transfer"
          onDone={(outcome: { status: string }) =>
            setTransferNote(
              outcome.status === "pending"
                ? "That is over the organization's limit, so it waits for a second signer to approve."
                : "Transfer done.",
            )
          }
        >
          <div class="row">
            <label>
              To
              <select name="toAccountId">
                <For each={account().targets} keyed={(target) => target.id}>
                  {(target) => <option value={target().id}>{target().label}</option>}
                </For>
              </select>
            </label>
            <label>
              Amount
              <input name="amount" inputmode="decimal" placeholder="25.00" required />
            </label>
          </div>
          <label>
            Memo
            <input name="memo" required maxlength={140} />
          </label>
        </BankForm>
      </Show>

      <h2>Activity</h2>
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>What</th>
            <th>Memo</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          <For each={account().entries} keyed={(entry) => entry.id}>
            {(entry) => (
              <tr>
                <td>{entry().when}</td>
                <td>{entry().kind}</td>
                <td>{entry().memo}</td>
                <td class={entry().direction === "in" ? "in" : "out"}>
                  {entry().direction === "in" ? "" : "−"}
                  {formatUsd(entry().amount)}
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </main>
  );
}
