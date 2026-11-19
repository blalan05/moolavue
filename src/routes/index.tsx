import { Title } from "@solidjs/meta";
import type { RouteDefinition } from "@solidjs/router";

import { enterHome } from "../lib/session";

export const route = {
  preload: () => enterHome(),
} satisfies RouteDefinition;

export default function Home() {
  return (
    <main class="wrap">
      <Title>MoolaVue Bank</Title>
      <h1>This login is not on a member or staff profile.</h1>
      <p class="muted">Ask the branch to connect the login before using the bank.</p>
    </main>
  );
}
