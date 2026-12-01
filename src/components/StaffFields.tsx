import { For, Loading, createMemo, createSignal } from "solid-js";

import { searchPeople } from "../lib/staff";

export function AmountInput(props: { label?: string; name?: string }) {
  return (
    <label>
      {props.label ?? "Amount"}
      <input name={props.name ?? "amount"} inputmode="decimal" placeholder="25.00" required />
    </label>
  );
}

export function MemoInput(props: { value?: string }) {
  return (
    <label>
      Memo
      <input name="memo" value={props.value ?? ""} required maxlength={140} />
    </label>
  );
}

export function NicknameInput() {
  return (
    <label>
      Nickname
      <input name="nickname" maxlength={40} />
    </label>
  );
}

export function PersonFields() {
  return (
    <>
      <div class="row">
        <label>
          First name
          <input name="firstName" required maxlength={60} autocomplete="off" />
        </label>
        <label>
          Last name
          <input name="lastName" required maxlength={60} autocomplete="off" />
        </label>
      </div>
      <div class="row">
        <label>
          Date of birth
          <input name="dateOfBirth" type="date" required />
        </label>
        <label>
          Tax ID, last four
          <input name="taxIdLast4" inputmode="numeric" pattern="\d{4}" maxlength={4} required autocomplete="off" />
        </label>
      </div>
    </>
  );
}

export function ContactFields() {
  return (
    <div class="row">
      <label>
        Email
        <input name="email" type="email" autocomplete="off" />
      </label>
      <label>
        Phone
        <input name="phone" type="tel" autocomplete="off" />
      </label>
    </div>
  );
}

export function AddressFields() {
  return (
    <>
      <div class="row">
        <label>
          Street
          <input name="line1" required maxlength={100} autocomplete="off" />
        </label>
        <label>
          Apartment or suite
          <input name="line2" maxlength={100} autocomplete="off" />
        </label>
      </div>
      <div class="row">
        <label>
          City
          <input name="city" required maxlength={60} autocomplete="off" />
        </label>
        <label>
          State
          <input name="state" required maxlength={2} placeholder="WI" autocomplete="off" />
        </label>
        <label>
          ZIP code
          <input name="postalCode" required maxlength={10} inputmode="numeric" autocomplete="off" />
        </label>
      </div>
    </>
  );
}

export function PersonSearch(props: { exclude: string[] }) {
  const [term, setTerm] = createSignal("");
  const matches = createMemo(() => {
    const text = term().trim();
    return text.length < 2 ? [] : searchPeople(text);
  });

  return (
    <>
      <label>
        Search by name or email
        <input
          type="search"
          value={term()}
          placeholder="At least two letters"
          onInput={(event) => setTerm(event.currentTarget.value)}
          onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
        />
      </label>
      <Loading fallback={<p class="muted">Searching…</p>}>
        <fieldset class="choices">
          <legend class="sr-only">Matches</legend>
          <For
            each={matches().filter((match) => !props.exclude.includes(match.id))}
            fallback={<p class="muted">{term().trim().length < 2 ? "Type a name to search." : "No one matches."}</p>}
          >
            {(match) => (
              <label class="check">
                <input type="radio" name="personId" value={match.id} required />
                {match.name}
                <span class="muted"> · Born {match.dateOfBirth}</span>
              </label>
            )}
          </For>
        </fieldset>
      </Loading>
    </>
  );
}
