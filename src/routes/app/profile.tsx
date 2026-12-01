import { Title } from "@solidjs/meta";
import type { RouteDefinition } from "@solidjs/router";
import { For, Show, createMemo, createSignal } from "solid-js";

import { ActionError, BankForm } from "../../components/BankForm";
import { SecurityQuestionFields } from "../../components/SecurityQuestionFields";
import { US_STATES } from "../../domain/address";
import {
  changePassword,
  getProfile,
  getSecurity,
  setMemberAnswers,
  setMemberPin,
  updateMailingAddress,
} from "../../lib/member";

export const route = {
  preload: () => {
    void getProfile();
    void getSecurity();
  },
} satisfies RouteDefinition;

export default function Profile() {
  const profile = createMemo(() => getProfile());
  const security = createMemo(() => getSecurity());
  const [saved, setSaved] = createSignal("");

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

      <h2>Sign-in and verification</h2>
      <p class="muted">
        When you call or visit, staff may ask for your PIN or one of your security answers before making changes. Staff
        never see them; they only learn whether what you say matches.
      </p>
      <Show when={saved()}>
        <p class="notice" role="status">
          {saved()}
        </p>
      </Show>

      <section class="card stack">
        <h3>Password</h3>
        <BankForm action={changePassword} submitLabel="Change password" onDone={() => setSaved("Password changed.")}>
          <CurrentPassword />
          <div class="row">
            <label>
              New password
              <input name="newPassword" type="password" autocomplete="new-password" minlength={10} required />
            </label>
            <label>
              New password again
              <input name="confirmPassword" type="password" autocomplete="new-password" minlength={10} required />
            </label>
          </div>
        </BankForm>
      </section>

      <section class="card stack">
        <h3>Verification PIN</h3>
        <p class="muted">{security().hasPin ? "A PIN is set. Saving replaces it." : "No PIN yet."}</p>
        <BankForm
          action={setMemberPin}
          submitLabel={security().hasPin ? "Change PIN" : "Set PIN"}
          onDone={() => setSaved("PIN saved.")}
        >
          <div class="row">
            <label>
              PIN, 4 to 6 digits
              <input name="pin" type="password" inputmode="numeric" pattern="\d{4,6}" autocomplete="off" required />
            </label>
            <label>
              PIN again
              <input name="confirmPin" type="password" inputmode="numeric" pattern="\d{4,6}" autocomplete="off" required />
            </label>
          </div>
          <CurrentPassword />
        </BankForm>
      </section>

      <section class="card stack">
        <h3>Security questions</h3>
        <p class="muted">
          {security().questionIds.length > 0
            ? `${security().questionIds.length} answers on file. Saving replaces all of them.`
            : "No answers yet. Answer at least two."}{" "}
          Capital letters, spaces, and punctuation do not matter.
        </p>
        <BankForm action={setMemberAnswers} submitLabel="Save answers" onDone={() => setSaved("Security answers saved.")}>
          <SecurityQuestionFields current={security().questionIds} />
          <CurrentPassword />
        </BankForm>
      </section>
    </main>
  );
}

function CurrentPassword() {
  return (
    <label>
      Current password
      <input name="currentPassword" type="password" autocomplete="current-password" required />
    </label>
  );
}
