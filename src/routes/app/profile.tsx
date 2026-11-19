import { Title } from "@solidjs/meta";
import type { RouteDefinition } from "@solidjs/router";
import { For, createMemo } from "solid-js";

import { ActionError } from "../../components/BankForm";
import { US_STATES } from "../../domain/address";
import { getProfile, updateMailingAddress } from "../../lib/member";

export const route = {
  preload: () => void getProfile(),
} satisfies RouteDefinition;

export default function Profile() {
  const profile = createMemo(() => getProfile());

  return (
    <main class="wrap">
      <Title>Profile - MoolaVue Bank</Title>
      <p class="eyebrow">Member</p>
      <h1>{profile().name}</h1>
      <dl class="facts">
        <div>
          <dt>Email</dt>
          <dd>{profile().email ?? "None on file"}</dd>
        </div>
        <div>
          <dt>Phone</dt>
          <dd>{profile().phone ?? "None on file"}</dd>
        </div>
        <div>
          <dt>Date of birth</dt>
          <dd>{profile().dateOfBirth}</dd>
        </div>
        <div>
          <dt>Tax ID</dt>
          <dd>••• •• {profile().taxIdLast4}</dd>
        </div>
      </dl>
      <h2>Addresses</h2>
      <For each={profile().addresses}>
        {(address) => (
          <p>
            <span class="eyebrow">{address.kind}</span>
            <br />
            {address.lines.join(", ")}
          </p>
        )}
      </For>
      <h2>Mailing address</h2>
      <p class="muted">
        You can change the mailing address on your own profile. Residential address changes stay with the branch.
      </p>
      <form action={updateMailingAddress} method="post" class="stack">
        <label>
          Street
          <input name="line1" value={profile().mailing.line1} required />
        </label>
        <label>
          Line 2
          <input name="line2" value={profile().mailing.line2} />
        </label>
        <div class="row">
          <label>
            City
            <input name="city" value={profile().mailing.city} required />
          </label>
          <label>
            State
            <select name="state" value={profile().mailing.state || "WI"}>
              <For each={US_STATES}>
                {(state) => <option value={state}>{state}</option>}
              </For>
            </select>
          </label>
          <label>
            ZIP
            <input name="postalCode" value={profile().mailing.postalCode} required />
          </label>
        </div>
        <ActionError action={updateMailingAddress} />
        <button type="submit">Save mailing address</button>
      </form>
    </main>
  );
}
