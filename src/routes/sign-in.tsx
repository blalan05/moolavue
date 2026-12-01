import { Title } from "@solidjs/meta";
import type { RouteDefinition } from "@solidjs/router";

import { ActionError } from "../components/BankForm";
import { enterSignIn, signIn } from "../lib/session";

export const route = {
  preload: () => enterSignIn(),
} satisfies RouteDefinition;

export default function SignIn() {
  return (
    <main class="wrap narrow">
      <Title>Sign in - MoolaVue Bank</Title>
      <p class="eyebrow">MoolaVue Bank</p>
      <h1>Sign in</h1>
      <p class="muted">
        Local practice data. Every seeded login uses the password <code>MoolaVue-learn-1</code>.
      </p>
      <form action={signIn} method="post" class="stack">
        <label>
          Email
          <input name="email" type="email" autocomplete="username" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autocomplete="current-password" required />
        </label>
        <ActionError action={signIn} />
        <button type="submit">Sign in</button>
      </form>
      <ul class="plain">
        <li><code>jordan@moolavue.test</code> — member, joint checking and a custodial account</li>
        <li><code>riley@moolavue.test</code> — joint owner on the household checking</li>
        <li><code>avery@moolavue.test</code> — teller at the Main Street branch</li>
        <li><code>casey@moolavue.test</code> — manager of the Monroe Street branch, with its reports</li>
        <li><code>morgan@moolavue.test</code> — bank president, with reports for every branch</li>
      </ul>
    </main>
  );
}
