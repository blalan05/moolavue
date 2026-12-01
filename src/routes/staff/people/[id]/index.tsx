import { For, Show } from "solid-js";

import { AccountMenu, accountHref, useMemberDesk } from "../../../../components/MemberDesk";
import { formatUsd } from "../../../../domain/money";

export default function MemberAccounts() {
  const desk = useMemberDesk();

  return (
    <>
      <h2>Accounts</h2>
      <Show when={desk.person().accounts.length > 0} fallback={<p class="muted">No accounts yet.</p>}>
        <div class="account-list">
          <For each={desk.person().accounts}>
            {(account) => (
              <section class={{ card: true, "account-row": true, frozen: account.status === "FROZEN" }}>
                <div class="account-main">
                  <p class="eyebrow">
                    <Show when={account.organization}>
                      {(organization) => (
                        <>
                          <a href={`/staff/organizations/${organization().id}`}>{organization().name}</a> ·{" "}
                        </>
                      )}
                    </Show>
                    {account.product} · {account.role} · {account.status}
                  </p>
                  <h3>
                    <a href={accountHref(desk.person().id, account.id)}>{account.nickname ?? account.product}</a>
                  </h3>
                  <p class="muted">
                    {account.number} · {account.owners.join(", ")}
                  </p>
                </div>
                <dl class="balances">
                  <div>
                    <dt>Current balance</dt>
                    <dd class="money">{formatUsd(account.balance)}</dd>
                  </div>
                  <div>
                    <dt>Available</dt>
                    <dd class="money">{formatUsd(account.available)}</dd>
                  </div>
                </dl>
                <AccountMenu account={account} showView />
              </section>
            )}
          </For>
        </div>
      </Show>
    </>
  );
}
