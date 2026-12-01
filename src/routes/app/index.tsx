import { Title } from "@solidjs/meta";
import type { RouteDefinition } from "@solidjs/router";
import { For, Show, createMemo } from "solid-js";

import { ActionError } from "../../components/BankForm";
import { formatUsd } from "../../domain/money";
import { approveRequest, closeRequest, getApprovals, getHome } from "../../lib/member";

export const route = {
  preload: () => {
    void getHome();
    void getApprovals();
  },
} satisfies RouteDefinition;

export default function MemberHome() {
  const home = createMemo(() => getHome());
  const approvals = createMemo(() => getApprovals());

  return (
    <main class="wrap">
      <Title>Accounts - MoolaVue Bank</Title>
      <p class="eyebrow">Member</p>
      <h1>{`${home().person.firstName}'s accounts`}</h1>
      <p class="muted">{householdLine(home().household)}</p>

      <Show when={approvals().length > 0}>
        <section class="card approvals">
          <h2>Waiting for a second signer</h2>
          <ul class="toggle-list">
            <For each={approvals()} keyed={(request) => request.id}>
              {(request) => (
                <li>
                  <span>
                    <strong>
                      {request().kind} of {formatUsd(request().amount)}
                    </strong>
                    <span class="muted">
                      {" "}
                      · {request().organization} · from {request().from}
                      {request().to ? ` to ${request().to}` : ""} · “{request().memo}” · asked by{" "}
                      {request().mine ? "you" : request().requestedBy}, {request().when}
                    </span>
                  </span>
                  <span class="detail-actions">
                    <Show
                      when={!request().mine}
                      fallback={
                        <form action={closeRequest.with(request().id)} method="post">
                          <button type="submit" class="small danger">
                            Cancel
                          </button>
                        </form>
                      }
                    >
                      <Show
                        when={!request().atCounter}
                        fallback={<span class="muted">Approve at a branch, where the cash is handed over.</span>}
                      >
                        <form action={approveRequest.with(request().id)} method="post">
                          <button type="submit" class="small">
                            Approve
                          </button>
                        </form>
                      </Show>
                      <form action={closeRequest.with(request().id)} method="post">
                        <button type="submit" class="small danger">
                          Decline
                        </button>
                      </form>
                    </Show>
                  </span>
                </li>
              )}
            </For>
          </ul>
          <ActionError action={approveRequest} />
          <ActionError action={closeRequest} />
        </section>
      </Show>

      <div class="cards">
        <For each={home().accounts} keyed={(account) => account.id}>
          {(account) => (
            <a class="card" href={`/app/accounts/${account().id}`}>
              <p class="eyebrow">
                {account().organization ? `${account().organization} · ` : ""}
                {account().product} · {account().role}
              </p>
              <h2>{account().nickname ?? account().product}</h2>
              <p class="money">{formatUsd(account().balance)}</p>
              <p class="muted">
                {account().number} · {account().branchName}
              </p>
              <p class="muted">Available {formatUsd(account().available)}</p>
            </a>
          )}
        </For>
      </div>
    </main>
  );
}

function householdLine(
  household: { name: string; members: { name: string; role: string }[] } | null,
) {
  if (!household) return "No household on file.";
  return `${household.name}: ${household.members.map((member) => `${member.name} (${member.role})`).join(", ")}`;
}
