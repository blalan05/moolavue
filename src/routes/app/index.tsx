import { Title } from "@solidjs/meta";
import type { RouteDefinition } from "@solidjs/router";
import { For, createMemo } from "solid-js";

import { formatUsd } from "../../domain/money";
import { getHome } from "../../lib/member";

export const route = {
  preload: () => void getHome(),
} satisfies RouteDefinition;

export default function MemberHome() {
  const home = createMemo(() => getHome());

  return (
    <main class="wrap">
      <Title>Accounts - MoolaVue Bank</Title>
      <p class="eyebrow">Member</p>
      <h1>{`${home().person.firstName}'s accounts`}</h1>
      <p class="muted">{householdLine(home().household)}</p>
      <div class="cards">
        <For each={home().accounts} keyed={(account) => account.id}>
          {(account) => (
            <a class="card" href={`/app/accounts/${account().id}`}>
              <p class="eyebrow">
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
