import { Title } from "@solidjs/meta";
import { type RouteDefinition, type RouteProps } from "@solidjs/router";
import { For, Show, createMemo } from "solid-js";

import { BankForm } from "../../../components/BankForm";
import { formatUsd } from "../../../domain/money";
import { getStaffPerson, openAccount, postCash } from "../../../lib/staff";

export const route = {
  preload: ({ params }) => void getStaffPerson(params.id!),
} satisfies RouteDefinition;

export default function StaffPerson(props: RouteProps<"/staff/people/:id">) {
  const person = createMemo(() => getStaffPerson(props.params.id));

  return (
    <main class="wrap">
      <Title>{person().name} - Staff desk</Title>
      <p class="eyebrow">
        <a href="/staff">Members</a> · {person().staffRole} at {person().staffBranch}
      </p>
      <h1>{person().name}</h1>
      <p class="muted">
        {person().email ?? "No email"} · {person().phone ?? "No phone"} · Born {person().dateOfBirth} · Tax
        ID ••• •• {person().taxIdLast4} · {person().hasLogin ? "Has a login" : "No login"}
      </p>
      <p class="muted">
        {person().households.map((household) => `${household.name} (${household.role})`).join(", ") ||
          "No household"}
      </p>

      <h2>Addresses</h2>
      <ul class="plain">
        <For each={person().addresses}>
          {(address) => (
            <li>
              {address.kind}: {address.line}
            </li>
          )}
        </For>
      </ul>

      <h2>Open an account</h2>
      <p class="muted">Opens in your branch with this person as the primary owner, and posts the opening deposit.</p>
      <BankForm action={openAccount.with(person().id)} submitLabel="Open account">
        <div class="row">
          <label>
            Product
            <select name="product">
              <option value="CHECKING">Checking</option>
              <option value="SAVINGS">Savings</option>
            </select>
          </label>
          <label>
            Nickname
            <input name="nickname" maxlength={40} />
          </label>
          <label>
            Opening deposit
            <input name="amount" inputmode="decimal" placeholder="25.00" required />
          </label>
        </div>
        <label>
          Memo
          <input name="memo" value="Opening deposit" required maxlength={140} />
        </label>
      </BankForm>

      <h2>Accounts</h2>
      <For each={person().accounts}>
        {(account) => (
          <section class="card">
            <p class="eyebrow">
              {account.product} · {account.role} · {account.status}
            </p>
            <h3>{account.nickname ?? account.product}</h3>
            <p class="money">{formatUsd(account.balance)}</p>
            <p class="muted">
              {account.number} · Available {formatUsd(account.available)}
            </p>
            <p class="muted">{account.owners.join(", ")}</p>
            <Show when={account.status === "OPEN"}>
              <BankForm action={postCash.with(account.id)} submitLabel="Post">
                <div class="row">
                  <label>
                    Kind
                    <select name="direction">
                      <option value="deposit">Deposit</option>
                      <option value="withdrawal">Withdrawal</option>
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
          </section>
        )}
      </For>
    </main>
  );
}
