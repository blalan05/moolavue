import { Title } from "@solidjs/meta";
import type { RouteDefinition } from "@solidjs/router";
import { httpStatus } from "@solidjs/web";

export const route = {
  preload: () => httpStatus(404),
} satisfies RouteDefinition;

export default function NotFound() {
  return (
    <main class="wrap">
      <Title>Not found - MoolaVue Bank</Title>
      <h1>That page is not in the branch.</h1>
      <p>
        <a href="/">Back to MoolaVue Bank</a>
      </p>
    </main>
  );
}
