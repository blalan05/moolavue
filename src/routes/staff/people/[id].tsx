import { Title } from "@solidjs/meta";
import { type RouteDefinition, type RouteProps, useSubmissions } from "@solidjs/router";
import { For, Show, createEffect, createMemo, createSignal, onSettled } from "solid-js";

import { ActionError, BankForm } from "../../../components/BankForm";
import { Dialog } from "../../../components/Dialog";
import {
  type ActionName,
  type Focus,
  MemberDesk,
  MenuItem,
  type Person,
} from "../../../components/MemberDesk";
import { SecurityQuestionFields } from "../../../components/SecurityQuestionFields";
import {
  AmountInput,
  MemoInput,
  NicknameInput,
  PersonFields,
  PersonSearch,
} from "../../../components/StaffFields";
import { formatUsd } from "../../../domain/money";
import { PHOTO_ID_KINDS } from "../../../domain/verification";
import {
  addOwner,
  addToHousehold,
  changeHouseholdRole,
  getStaffPerson,
  newHousehold,
  openAccount,
  openChild,
  postCash,
  removeFromHousehold,
  resetPassword,
  setFrozen,
  setLogin,
  staffSetAnswers,
  staffSetPin,
  transferFunds,
  unlockVerify,
  verifyPhotoId,
  verifyPin,
  verifyQuestion,
} from "../../../lib/staff";

export const route = {
  preload: ({ params }) => void getStaffPerson(params.id!),
} satisfies RouteDefinition;

const LABELS: Partial<Record<ActionName, string>> = {
  transfer: "transfer money",
  owner: "add a co-owner",
  password: "reset the password",
  login: "turn the login back on",
  security: "change the PIN or answers",
};

export default function StaffPerson(props: RouteProps<"/staff/people/:id">) {
  const person = createMemo(() => getStaffPerson(props.params.id));
  const openAccounts = createMemo(() => person().accounts.filter((account) => account.status === "OPEN"));
  const liveAccounts = createMemo(() => person().accounts.filter((account) => account.status !== "CLOSED"));
  const [active, setActive] = createSignal<ActionName | null>(null);
  const [afterVerify, setAfterVerify] = createSignal<ActionName | null>(null);
  const [focus, setFocus] = createSignal<Focus | null>(null);
  const focused = (side?: Focus["side"]) => {
    const current = focus();
    return current && (!side || current.side === side) ? current.accountId : undefined;
  };
  let actionsMenu!: HTMLDetailsElement;
  let detailsMenu!: HTMLDetailsElement;

  const [now, setNow] = createSignal(Date.now());
  onSettled(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  });
  const isVerified = () => (person().verification.verifiedUntilMs ?? 0) > now();
  const needsVerification = (name: ActionName) =>
    name === "transfer" ||
    name === "owner" ||
    name === "password" ||
    name === "security" ||
    (name === "login" && !person().loginEnabled);

  const choose = (name: ActionName, target?: Focus) => {
    actionsMenu.open = false;
    detailsMenu.open = false;
    setFocus(target ?? null);
    if (needsVerification(name) && !isVerified()) {
      setAfterVerify(name);
      setActive("verify");
      return;
    }
    setActive(name);
  };
  const verified = () => {
    const next = afterVerify();
    setAfterVerify(null);
    setActive(next);
  };
  const close = () => {
    setAfterVerify(null);
    setFocus(null);
    setActive(null);
  };
  const sameOwnerAsFocus = (account: Person["accounts"][number]) => {
    const target = person().accounts.find((item) => item.id === focused());
    return !target || target.organization?.id === account.organization?.id;
  };
  const [notice, setNotice] = createSignal("");
  const finished = (outcome: { status: "posted" | "pending" }) => {
    close();
    setNotice(
      outcome.status === "pending"
        ? "That is over the organization's limit, so it is waiting for a second signer. Approve it from the organization's page."
        : "",
    );
  };
  const dialog = (name: ActionName) => ({
    get open() {
      return active() === name;
    },
    onClose: close,
  });

  return (
    <main class="wrap">
      <Title>{person().name} - Staff desk</Title>
      <p class="eyebrow">
        <a href="/staff">Members</a> · {person().staffRole} at {person().staffBranch}
      </p>
      <div class="title-row">
        <h1>{person().name}</h1>
        <VerificationPill person={person()} verified={isVerified()} onClick={() => choose("verify")} />
        <details class="menu" ref={(el) => (detailsMenu = el)}>
          <summary class="icon-button" aria-label="Member details" title="Member details">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2" />
              <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" fill="none" stroke="currentColor" stroke-width="2" />
            </svg>
          </summary>
          <div class="menu-panel">
            <dl>
              <dt>Email</dt>
              <dd>{person().email ?? "No email"}</dd>
              <dt>Phone</dt>
              <dd>{person().phone ?? "No phone"}</dd>
              <dt>Born</dt>
              <dd>{person().dateOfBirth}</dd>
              <dt>Tax ID</dt>
              <dd>••• •• {person().taxIdLast4}</dd>
              <dt>Online login</dt>
              <dd class="detail-row">
                <span>{!person().hasLogin ? "No login" : person().loginEnabled ? "On" : "Turned off"}</span>
                <Show when={person().hasLogin}>
                  <span class="detail-actions">
                    <button type="button" class="small" onClick={() => choose("login")}>
                      {person().loginEnabled ? "Turn off" : "Turn on"}
                    </button>
                    <button type="button" class="small" onClick={() => choose("password")}>
                      Reset password
                    </button>
                  </span>
                </Show>
              </dd>
              <dt>Verification</dt>
              <dd class="detail-row">
                <span>
                  {[
                    person().verification.hasPin ? "PIN set" : "No PIN",
                    `${person().verification.questions.length} security answers`,
                  ].join(" · ")}
                </span>
                <span class="detail-actions">
                  <button type="button" class="small" onClick={() => choose("verify")}>
                    Verify
                  </button>
                  <button type="button" class="small" onClick={() => choose("security")}>
                    Change
                  </button>
                </span>
              </dd>
              <dt>Household</dt>
              <dd class="detail-row">
                <span>
                  {person().households.map((household) => `${household.name} (${household.role})`).join(", ") ||
                    "No household"}
                </span>
                <span class="detail-actions">
                  <button type="button" class="small" onClick={() => choose("household")}>
                    Manage
                  </button>
                </span>
              </dd>
              <Show when={person().organizations.length > 0}>
                <dt>Organizations</dt>
                <dd>
                  <ul class="plain">
                    <For each={person().organizations}>
                      {(organization) => (
                        <li>
                          <a href={`/staff/organizations/${organization.id}`}>{organization.name}</a>
                          <span class="muted">
                            {" "}
                            · {[organization.title, organization.roles].filter(Boolean).join(" · ")}
                          </span>
                        </li>
                      )}
                    </For>
                  </ul>
                </dd>
              </Show>
              <For each={person().addresses}>
                {(address) => (
                  <>
                    <dt>{address.kind} address</dt>
                    <dd>{address.line}</dd>
                  </>
                )}
              </For>
            </dl>
          </div>
        </details>
        <details class="menu actions" ref={(el) => (actionsMenu = el)}>
          <summary class="menu-button">
            Actions
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </svg>
          </summary>
          <div class="menu-panel menu-list" role="menu">
            <p class="menu-heading">Money</p>
            <MenuItem disabled={openAccounts().length === 0} onClick={() => choose("cash")}>
              Deposit or withdraw cash
            </MenuItem>
            <MenuItem
              disabled={openAccounts().length < 2 || !openAccounts().some((account) => account.canDebit)}
              onClick={() => choose("transfer")}
            >
              Transfer between accounts
            </MenuItem>
            <p class="menu-heading">Accounts</p>
            <MenuItem onClick={() => choose("open")}>Open an account</MenuItem>
            <MenuItem onClick={() => choose("child")}>Open a child account</MenuItem>
            <MenuItem disabled={liveAccounts().length === 0} onClick={() => choose("owner")}>
              Add a co-owner
            </MenuItem>
            <MenuItem disabled={liveAccounts().length === 0} onClick={() => choose("freeze")}>
              Freeze or unfreeze
            </MenuItem>
            <MenuItem disabled={person().accounts.length === 0} onClick={() => choose("export")}>
              Export transactions
            </MenuItem>
            <p class="menu-heading">Member</p>
            <MenuItem onClick={() => choose("verify")}>Verify identity</MenuItem>
            <MenuItem onClick={() => choose("security")}>Change PIN or security answers</MenuItem>
            <MenuItem onClick={() => choose("household")}>Manage household</MenuItem>
            <Show when={person().hasLogin}>
              <MenuItem onClick={() => choose("login")}>
                {person().loginEnabled ? "Turn off online login" : "Turn on online login"}
              </MenuItem>
              <MenuItem onClick={() => choose("password")}>Reset password</MenuItem>
            </Show>
          </div>
        </details>
      </div>

      <Show when={notice()}>
        <p class="notice">{notice()}</p>
      </Show>
      <MemberDesk value={{ person, choose }}>{props.children}</MemberDesk>

      <Dialog title="Deposit or withdraw cash" {...dialog("cash")}>
        <BankForm action={postCash.with(person().id)} submitLabel="Post" onDone={finished}>
          <AccountSelect name="accountId" label="Account" accounts={openAccounts()} selected={focused()} />
          <div class="row">
            <label>
              Kind
              <select name="direction">
                <option value="deposit">Deposit</option>
                <option value="withdrawal">Withdrawal</option>
              </select>
            </label>
            <AmountInput />
          </div>
          <MemoInput />
        </BankForm>
      </Dialog>

      <Dialog title="Transfer between accounts" {...dialog("transfer")}>
        <BankForm action={transferFunds.with(person().id)} submitLabel="Transfer" onDone={finished}>
          <AccountSelect
            name="fromAccountId"
            label="From"
            accounts={openAccounts().filter(
              (account) => account.canDebit && account.id !== focused("to") && sameOwnerAsFocus(account),
            )}
            selected={focused("from")}
          />
          <AccountSelect
            name="toAccountId"
            label="To"
            accounts={openAccounts().filter((account) => account.id !== focused("from") && sameOwnerAsFocus(account))}
            selected={focused("to")}
          />
          <p class="muted">Business and personal money stay separate: both accounts need the same owner.</p>
          <AmountInput />
          <MemoInput value="Transfer" />
        </BankForm>
      </Dialog>

      <Dialog title="Open an account" {...dialog("open")}>
        <p class="muted">Opens in your branch with {person().name} as the primary owner, and posts the opening deposit.</p>
        <BankForm action={openAccount.with(person().id)} submitLabel="Open account" onDone={close}>
          <div class="row">
            <label>
              Product
              <select name="product">
                <option value="CHECKING">Checking</option>
                <option value="SAVINGS">Savings</option>
              </select>
            </label>
            <NicknameInput />
          </div>
          <AmountInput label="Opening deposit" />
          <MemoInput value="Opening deposit" />
        </BankForm>
      </Dialog>

      <Dialog title="Open a child account" {...dialog("child")}>
        <p class="muted">
          Adds the child as a new person and opens a savings account in your branch, with the child as the minor owner and{" "}
          {person().name} as custodian. The child joins {person().name}'s household.
        </p>
        <BankForm action={openChild.with(person().id)} submitLabel="Open child account" onDone={close}>
          <PersonFields />
          <div class="row">
            <NicknameInput />
            <AmountInput label="Opening deposit" />
          </div>
          <MemoInput value="Opening deposit" />
        </BankForm>
      </Dialog>

      <Dialog title="Add a co-owner" {...dialog("owner")}>
        <CoOwnerForm person={person()} accounts={liveAccounts()} selected={focused()} onDone={close} />
      </Dialog>

      <Dialog title="Freeze or unfreeze" {...dialog("freeze")}>
        <p class="muted">A frozen account keeps its money but takes no deposits, withdrawals, or transfers.</p>
        <ul class="toggle-list">
          <For each={liveAccounts().filter((account) => !focused() || account.id === focused())}>
            {(account) => (
              <li>
                <span>
                  <strong>{account.nickname ?? account.product}</strong>
                  <span class="muted"> · {account.number} · {account.status === "FROZEN" ? "Frozen" : "Open"}</span>
                </span>
                <form action={setFrozen.with(person().id, account.id, account.status !== "FROZEN")} method="post">
                  <button type="submit" class={account.status === "FROZEN" ? undefined : "danger"}>
                    {account.status === "FROZEN" ? "Unfreeze" : "Freeze"}
                  </button>
                </form>
              </li>
            )}
          </For>
        </ul>
        <ActionError action={setFrozen} />
      </Dialog>

      <Dialog title="Export transactions" {...dialog("export")}>
        <form
          method="get"
          action={`/api/staff/people/${person().id}/transactions`}
          class="stack"
          onSubmit={() => queueMicrotask(close)}
        >
          <fieldset class="choices">
            <legend>Accounts</legend>
            <For each={person().accounts}>
              {(account) => (
                <label class="check">
                  <input
                    type="checkbox"
                    name="account"
                    value={account.id}
                    checked={!focused() || account.id === focused()}
                  />
                  {account.nickname ?? account.product} · {account.number}
                </label>
              )}
            </For>
          </fieldset>
          <p class="muted">Downloads a CSV with each posting and the running balance, in Central time.</p>
          <button type="submit">Download CSV</button>
        </form>
      </Dialog>

      <Dialog title={person().loginEnabled ? "Turn off online login" : "Turn on online login"} {...dialog("login")}>
        <p class="muted">
          {person().loginEnabled
            ? `${person().name} will be signed out everywhere and cannot sign in until a staff member turns the login back on.`
            : `${person().name} will be able to sign in again with their existing password.`}
        </p>
        <BankForm
          action={setLogin.with(person().id, !person().loginEnabled)}
          submitLabel={person().loginEnabled ? "Turn off login" : "Turn on login"}
          onDone={close}
        />
      </Dialog>

      <Dialog title="Reset password" {...dialog("password")}>
        <PasswordReset person={person()} open={active() === "password"} onClose={close} />
      </Dialog>

      <Dialog title="Manage household" {...dialog("household")}>
        <HouseholdManager person={person()} />
      </Dialog>

      <Dialog title="Verify identity" {...dialog("verify")}>
        <Show when={afterVerify()}>
          {(next) => <p class="notice">Verify {person().name} first, then you can {LABELS[next()]}.</p>}
        </Show>
        <VerifyPanel person={person()} onVerified={verified} />
      </Dialog>

      <Dialog title="Change PIN or security answers" {...dialog("security")}>
        <p class="muted">
          Do this with {person().name} present, and let them type. Saving replaces what is on file; nobody can read the
          old values.
        </p>
        <h3>PIN</h3>
        <BankForm action={staffSetPin.with(person().id)} submitLabel="Save PIN" onDone={close}>
          <div class="row">
            <label>
              New PIN, 4 to 6 digits
              <input name="pin" type="password" inputmode="numeric" pattern="\d{4,6}" autocomplete="off" required />
            </label>
          </div>
        </BankForm>
        <h3>Security questions</h3>
        <BankForm action={staffSetAnswers.with(person().id)} submitLabel="Save answers" onDone={close}>
          <SecurityQuestionFields current={person().verification.questions.map((question) => question.id)} />
        </BankForm>
      </Dialog>
    </main>
  );
}

function PasswordReset(props: { person: Person; open: boolean; onClose: () => void }) {
  const [password, setPassword] = createSignal<string | null>(null);
  createEffect(
    () => props.open,
    (open) => {
      if (!open) setPassword(null);
    },
  );

  return (
    <Show
      when={password()}
      fallback={
        <>
          <p class="muted">
            Sets a new temporary password for {props.person.name} and signs them out everywhere. Their old password stops
            working. You'll see the new one once, to give to them.
          </p>
          <BankForm
            action={resetPassword.with(props.person.id)}
            submitLabel="Reset password"
            onDone={(result: string) => setPassword(result)}
          />
        </>
      }
    >
      {(value) => (
        <div class="stack">
          <p>Give {props.person.name} this temporary password. It won't be shown again.</p>
          <p class="secret">
            <code>{value()}</code>
            <button type="button" class="small" onClick={() => void navigator.clipboard.writeText(value())}>
              Copy
            </button>
          </p>
          <p class="muted">Ask them to change it from their profile after signing in.</p>
          <button type="button" onClick={() => props.onClose()}>
            Done
          </button>
        </div>
      )}
    </Show>
  );
}

const HOUSEHOLD_ROLES = [
  ["PRIMARY", "Primary"],
  ["SPOUSE", "Spouse"],
  ["CHILD", "Child"],
  ["OTHER", "Other"],
] as const;

// Saves on change. A refused change puts the select back on the saved role.
function HouseholdRoleForm(props: { memberId: string; householdId: string; personId: string; role: string }) {
  let form!: HTMLFormElement;
  const submissions = useSubmissions(changeHouseholdRole);
  createEffect(
    () => {
      const latest = submissions.at(-1);
      return latest?.error && latest.input[2] === props.personId ? latest : null;
    },
    (refused) => {
      if (refused) (form.elements.namedItem("role") as HTMLSelectElement).value = props.role;
    },
  );

  return (
    <form
      ref={(el) => (form = el)}
      action={changeHouseholdRole.with(props.memberId, props.householdId, props.personId)}
      method="post"
    >
      <RoleSelect value={props.role} onChange={() => form.requestSubmit()} />
    </form>
  );
}

function RoleSelect(props: { value?: string; onChange?: () => void }) {
  return (
    <select name="role" aria-label="Household role" onChange={() => props.onChange?.()}>
      <For each={HOUSEHOLD_ROLES}>
        {([value, label]) => (
          <option value={value} selected={props.value === value}>
            {label}
          </option>
        )}
      </For>
    </select>
  );
}

function HouseholdManager(props: { person: Person }) {
  return (
    <div class="stack">
      <Show
        when={props.person.households.length > 0}
        fallback={
          <>
            <p class="muted">{props.person.name} is not in a household. Create one with them as the primary member.</p>
            <BankForm action={newHousehold.with(props.person.id)} submitLabel="Create household">
              <label>
                Household name
                <input name="name" value={`${props.person.name.split(" ").at(-1)} household`} required maxlength={60} />
              </label>
            </BankForm>
          </>
        }
      >
        <For each={props.person.households}>
          {(household) => (
            <section class="household">
              <h3>{household.name}</h3>
              <ul class="toggle-list">
                <For each={household.members}>
                  {(member) => (
                    <li>
                      <span>
                        <a href={`/staff/people/${member.personId}`}>{member.name}</a>
                        <span class="muted"> · Born {member.dateOfBirth}</span>
                      </span>
                      <span class="detail-actions">
                        <HouseholdRoleForm
                          memberId={props.person.id}
                          householdId={household.id}
                          personId={member.personId}
                          role={member.role}
                        />
                        <form
                          action={removeFromHousehold.with(props.person.id, household.id, member.personId)}
                          method="post"
                        >
                          <button type="submit" class="small danger" aria-label={`Remove ${member.name}`}>
                            Remove
                          </button>
                        </form>
                      </span>
                    </li>
                  )}
                </For>
              </ul>
              <ActionError action={changeHouseholdRole} />
              <ActionError action={removeFromHousehold} />
              <AddHouseholdMember person={props.person} householdId={household.id} members={household.members} />
            </section>
          )}
        </For>
      </Show>
    </div>
  );
}

function AddHouseholdMember(props: {
  person: Person;
  householdId: string;
  members: Person["households"][number]["members"];
}) {
  return (
    <BankForm action={addToHousehold.with(props.person.id, props.householdId)} submitLabel="Add to household">
      <h4>Add someone</h4>
      <PersonSearch exclude={props.members.map((member) => member.personId)} />
      <label>
        Role
        <RoleSelect value="OTHER" />
      </label>
    </BankForm>
  );
}

function VerificationPill(props: { person: Person; verified: boolean; onClick: () => void }) {
  const state = () => {
    if (props.verified) return "verified";
    return props.person.verification.locked ? "locked" : "unverified";
  };
  return (
    <button type="button" class={["pill", state()]} onClick={() => props.onClick()}>
      {state() === "verified"
        ? `Verified by ${props.person.verification.verifiedBy} until ${props.person.verification.verifiedUntil?.split(", ").at(-1)}`
        : state() === "locked"
          ? "Verification locked"
          : "Not verified"}
    </button>
  );
}

function VerifyPanel(props: { person: Person; onVerified: () => void }) {
  const [method, setMethod] = createSignal<"pin" | "question" | "photo">(() =>
    props.person.verification.hasPin ? "pin" : "question",
  );
  const verification = () => props.person.verification;

  return (
    <div class="stack">
      <Show when={verification().locked}>
        <div class="notice danger">
          <p>
            PIN and question checks are locked after {verification().misses} misses. A photo ID check in person still
            works.
          </p>
          <Show
            when={props.person.canUnlock}
            fallback={<p class="muted">Ask a branch manager or the president to unlock it.</p>}
          >
            <BankForm action={unlockVerify.with(props.person.id)} submitLabel="Unlock verification" onDone={() => {}} />
          </Show>
        </div>
      </Show>

      <fieldset class="choices inline">
        <legend>Method</legend>
        <label class="check">
          <input type="radio" name="method" checked={method() === "pin"} onChange={() => setMethod("pin")} />
          PIN
        </label>
        <label class="check">
          <input type="radio" name="method" checked={method() === "question"} onChange={() => setMethod("question")} />
          Security question
        </label>
        <label class="check">
          <input type="radio" name="method" checked={method() === "photo"} onChange={() => setMethod("photo")} />
          Photo ID, in person
        </label>
      </fieldset>

      <Show when={method() === "pin"}>
        <Show when={verification().hasPin} fallback={<p class="muted">{props.person.name} has not set a PIN.</p>}>
          <BankForm action={verifyPin.with(props.person.id)} submitLabel="Check PIN" onDone={() => props.onVerified()}>
            <label>
              PIN the member gives you
              <input name="pin" type="password" inputmode="numeric" autocomplete="off" required />
            </label>
          </BankForm>
        </Show>
      </Show>

      <Show when={method() === "question"}>
        <Show
          when={verification().questions.length > 0}
          fallback={<p class="muted">{props.person.name} has no security answers on file.</p>}
        >
          <BankForm
            action={verifyQuestion.with(props.person.id)}
            submitLabel="Check answer"
            onDone={() => props.onVerified()}
          >
            <label>
              Ask
              <select name="questionId">
                <For each={verification().questions}>{(question) => <option value={question.id}>{question.text}</option>}</For>
              </select>
            </label>
            <label>
              Their answer
              <input name="answer" autocomplete="off" required />
            </label>
          </BankForm>
        </Show>
      </Show>

      <Show when={method() === "photo"}>
        <BankForm action={verifyPhotoId.with(props.person.id)} submitLabel="Record ID check" onDone={() => props.onVerified()}>
          <div class="row">
            <label>
              ID shown
              <select name="kind">
                <For each={PHOTO_ID_KINDS}>{(kind) => <option value={kind.id}>{kind.label}</option>}</For>
              </select>
            </label>
            <label>
              Last four of the ID number
              <input name="last4" maxlength={4} pattern="[A-Za-z0-9]{4}" autocomplete="off" required />
            </label>
          </div>
          <label class="check">
            <input type="checkbox" name="matches" value="yes" required />
            The photo matches the person at the counter, and the name and birth date ({props.person.dateOfBirth}) match
            this member.
          </label>
        </BankForm>
      </Show>

      <Show when={verification().recent.length > 0}>
        <h3>Recent checks</h3>
        <ul class="plain attempts">
          <For each={verification().recent}>
            {(event) => (
              <li>
                <span class={event.success ? "in" : "out"}>{event.success ? "Passed" : "Missed"}</span> · {event.method}
                {event.detail ? ` (${event.detail})` : ""} · {event.staff} · {event.when}
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  );
}

// Dialogs stay mounted between uses, so the starting account is set on the
// live select rather than through `selected` on an option.
function AccountSelect(props: { name: string; label: string; accounts: Person["accounts"]; selected?: string }) {
  let select!: HTMLSelectElement;
  createEffect(
    () => props.selected,
    (id) => {
      select.value = id ?? select.options[0]?.value ?? "";
    },
  );
  return (
    <label>
      {props.label}
      <select ref={(el) => (select = el)} name={props.name} required>
        <For each={props.accounts}>
          {(account) => (
            <option value={account.id}>
              {account.nickname ?? account.product} · {account.number} · {formatUsd(account.available)} available
            </option>
          )}
        </For>
      </select>
    </label>
  );
}

function CoOwnerForm(props: {
  person: Person;
  accounts: Person["accounts"];
  selected?: string;
  onDone: () => void;
}) {
  const [who, setWho] = createSignal<"existing" | "new">("existing");

  return (
    <BankForm action={addOwner.with(props.person.id)} submitLabel="Add co-owner" onDone={props.onDone}>
      <div class="row">
        <AccountSelect name="accountId" label="Account" accounts={props.accounts} selected={props.selected} />
        <label>
          Role
          <select name="role">
            <option value="JOINT">Joint owner</option>
            <option value="CUSTODIAN">Custodian</option>
          </select>
        </label>
      </div>
      <fieldset class="choices inline">
        <legend>Co-owner</legend>
        <label class="check">
          <input
            type="radio"
            name="who"
            value="existing"
            checked={who() === "existing"}
            onChange={() => setWho("existing")}
          />
          Someone already at the bank
        </label>
        <label class="check">
          <input type="radio" name="who" value="new" checked={who() === "new"} onChange={() => setWho("new")} />
          A new person
        </label>
      </fieldset>
      <Show
        when={who() === "existing"}
        fallback={
          <>
            <PersonFields />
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
          </>
        }
      >
        <PersonSearch exclude={[props.person.id]} />
      </Show>
    </BankForm>
  );
}
