import { Title } from "@solidjs/meta";
import type { RouteDefinition, RouteProps } from "@solidjs/router";
import { For, createMemo } from "solid-js";

import { searchPeople } from "../../lib/staff";

export const route = {
  preload: ({ location }) => void searchPeople(readQuery(location.query.q)),
} satisfies RouteDefinition;

export default function StaffHome(props: RouteProps<"/staff">) {
  const term = createMemo(() => readQuery(props.location.query.q));
  const people = createMemo(() => searchPeople(term()));

  return (
    <main class="wrap">
      <Title>Staff desk - MoolaVue Bank</Title>
      <p class="eyebrow">Staff desk</p>
      <h1>Members</h1>
      <form method="get" action="/staff" class="row">
        <label>
          Name or email
          <input name="q" value={term()} placeholder="Harper" />
        </label>
        <button type="submit">Search</button>
      </form>
      <ul class="plain">
        <For each={people()}>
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
    </main>
  );
}

function readQuery(value: string | string[] | undefined) {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
