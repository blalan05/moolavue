import { Title } from "@solidjs/meta";
import type { RouteDefinition, RouteProps } from "@solidjs/router";
import { For, Show, createMemo } from "solid-js";

import { searchOrganizations, searchPeople } from "../../lib/staff";

export const route = {
  preload: ({ location }) => {
    void searchPeople(readQuery(location.query.q));
    void searchOrganizations(readQuery(location.query.q));
  },
} satisfies RouteDefinition;

export default function StaffHome(props: RouteProps<"/staff">) {
  const term = createMemo(() => readQuery(props.location.query.q));
  const people = createMemo(() => searchPeople(term()));
  const organizations = createMemo(() => searchOrganizations(term()));

  return (
    <main class="wrap">
      <Title>Staff desk - MoolaVue Bank</Title>
      <p class="eyebrow">Staff desk</p>
      <div class="title-row">
        <h1>Members</h1>
        <span class="title-actions">
          <a class="button-link" href="/staff/people/new">
            New member
          </a>
          <a class="button-link secondary" href="/staff/organizations/new">
            New organization
          </a>
        </span>
      </div>
      <form method="get" action="/staff" class="row">
        <label>
          Name, email, or organization
          <input name="q" value={term()} placeholder="Harper" />
        </label>
        <button type="submit">Search</button>
      </form>

      <h2>People</h2>
      <ul class="plain">
        <For each={people()} fallback={<li class="muted">No one matches.</li>}>
          {(person) => (
            <li>
              <a href={`/staff/people/${person.id}`}>{person.name}</a>
              <span class="muted">
                {" "}
                · {person.email ?? "No email"} · Born {person.dateOfBirth}
              </span>
            </li>
          )}
        </For>
      </ul>

      <Show when={organizations().length > 0}>
        <h2>Organizations</h2>
        <ul class="plain">
          <For each={organizations()}>
            {(organization) => (
              <li>
                <a href={`/staff/organizations/${organization.id}`}>{organization.name}</a>
                <span class="muted">
                  {" "}
                  · {organization.type}
                  {organization.dbaName ? ` · doing business as ${organization.dbaName}` : ""}
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </main>
  );
}

function readQuery(value: string | string[] | undefined) {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
