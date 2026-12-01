import { Title } from "@solidjs/meta";
import { type RouteDefinition, type RouteProps } from "@solidjs/router";
import { For, Show, createMemo, createSignal, onSettled } from "solid-js";

import { ActionError, BankForm } from "../../../components/BankForm";
import { Dialog } from "../../../components/Dialog";
import { MenuItem } from "../../../components/MemberDesk";
import { AmountInput, MemoInput, NicknameInput, PersonSearch } from "../../../components/StaffFields";
import { formatUsd } from "../../../domain/money";
import {
  getStaffOrganization,
  orgCash,
  orgDecidePayment,
  orgOpenAccount,
  orgRemoveMember,
  orgSetDocument,
  orgSetFrozen,
  orgSetLimit,
  orgSetMember,
  orgTransfer,
} from "../../../lib/staff";

export const route = {
  preload: ({ params }) => void getStaffOrganization(params.id!),
} satisfies RouteDefinition;

type Organization = Awaited<ReturnType<typeof getStaffOrganization>>;
type Member = Organization["members"][number];
type ActionName = "cash" | "transfer" | "open" | "freeze" | "export" | "limit" | "member";

export default function StaffOrganization(props: RouteProps<"/staff/organizations/:id">) {
  const org = createMemo(() => getStaffOrganization(props.params.id));
  const openAccounts = createMemo(() => org().accounts.filter((account) => account.status === "OPEN"));
  const liveAccounts = createMemo(() => org().accounts.filter((account) => account.status !== "CLOSED"));
  const signers = createMemo(() => org().members.filter((member) => member.isSigner));
  const [active, setActive] = createSignal<ActionName | null>(null);
  const [notice, setNotice] = createSignal("");
  const [now, setNow] = createSignal(Date.now());
  onSettled(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  });
  const isVerified = (member: Member) => (member.verifiedUntilMs ?? 0) > now();
  let actionsMenu!: HTMLDetailsElement;

  const choose = (name: ActionName) => {
    actionsMenu.open = false;
    setActive(name);
  };
  const close = () => setActive(null);
  const dialog = (name: ActionName) => ({
    get open() {
      return active() === name;
    },
    onClose: close,
  });
  const finished = (outcome: { status: "posted" | "pending" }) => {
    close();
    setNotice(
      outcome.status === "pending"
        ? `That is over ${org().dualApproval} so it waits below for a second signer.`
        : "",
    );
  };

  return (
    <main class="wrap">
      <Title>{org().legalName} - Staff desk</Title>
      <p class="eyebrow">
        <a href="/staff">Members</a> · {org().staffRole} at {org().staffBranch}
      </p>
      <div class="title-row">
        <h1>{org().legalName}</h1>
        <span class="pill">{org().type}</span>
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
            <MenuItem disabled={openAccounts().length < 2} onClick={() => choose("transfer")}>
              Transfer between accounts
            </MenuItem>
            <p class="menu-heading">Accounts</p>
            <MenuItem onClick={() => choose("open")}>Open an account</MenuItem>
            <MenuItem disabled={liveAccounts().length === 0} onClick={() => choose("freeze")}>
              Freeze or unfreeze
            </MenuItem>
            <MenuItem disabled={org().accounts.length === 0} onClick={() => choose("export")}>
              Export transactions
            </MenuItem>
            <p class="menu-heading">Organization</p>
            <MenuItem onClick={() => choose("member")}>Add a person</MenuItem>
            <MenuItem onClick={() => choose("limit")}>Second-signer limit</MenuItem>
          </div>
        </details>
      </div>

      <Show when={notice()}>
        <p class="notice">{notice()}</p>
      </Show>

      <section class="card">
        <dl class="facts">
          <Show when={org().dbaName}>
            <div>
              <dt>Doing business as</dt>
              <dd>{org().dbaName}</dd>
            </div>
          </Show>
          <div>
            <dt>EIN</dt>
            <dd>{org().einLast4 ? `••-•••${org().einLast4}` : "None, uses the owner's SSN"}</dd>
          </div>
          <Show when={org().formationState}>
            <div>
              <dt>Formed in</dt>
              <dd>{org().formationState}</dd>
            </div>
          </Show>
          <div>
            <dt>Address</dt>
            <dd>{org().address}</dd>
          </div>
          <div>
            <dt>Contact</dt>
            <dd>{[org().phone, org().email].filter(Boolean).join(" · ") || "None on file"}</dd>
          </div>
          <div>
            <dt>Second signer</dt>
            <dd>{org().dualApproval ? `Needed above ${org().dualApproval}` : "Not needed"}</dd>
          </div>
        </dl>
      </section>

      <Show
        when={org().missing.length > 0}
        fallback={<p class="notice">The checklist is complete. Accounts can be opened.</p>}
      >
        <div class="notice danger">
          <p>Before opening an account, this organization still needs:</p>
          <ul class="plain">
            <For each={org().missing}>{(item) => <li>{item}</li>}</For>
          </ul>
        </div>
      </Show>

      <Show when={org().pending.length > 0}>
        <h2>Waiting for a second signer</h2>
        <ul class="toggle-list requests">
          <For each={org().pending}>
            {(request) => (
              <li>
                <span>
                  <strong>
                    {request.kind} of {formatUsd(request.amount)}
                  </strong>
                  <span class="muted">
                    {" "}
                    · from {request.from}
                    {request.to ? ` to ${request.to}` : ""} · “{request.memo}” · asked by {request.requestedBy},{" "}
                    {request.when}
                  </span>
                </span>
                <span class="detail-actions">
                  <DecisionForm
                    org={org()}
                    requestId={request.id}
                    decision="approve"
                    signers={signers().filter((member) => member.personId !== request.requestedById)}
                    isVerified={isVerified}
                  />
                  <DecisionForm
                    org={org()}
                    requestId={request.id}
                    decision="decline"
                    signers={signers()}
                    isVerified={isVerified}
                  />
                </span>
              </li>
            )}
          </For>
        </ul>
        <p class="muted">
          Whoever approves or declines must be verified on their own page first. The person who asked cancels by
          declining as themselves.
        </p>
        <ActionError action={orgDecidePayment} />
      </Show>

      <h2>People</h2>
      <Show when={org().members.length > 0} fallback={<p class="muted">No one yet. Add the people who act for it.</p>}>
        <ul class="toggle-list">
          <For each={org().members}>
            {(member) => (
              <li class="member-row">
                <span>
                  <a href={`/staff/people/${member.personId}`}>{member.name}</a>
                  <span class="muted">
                    {" "}
                    · {[member.title, member.roles].filter(Boolean).join(" · ")}
                    {member.isSigner ? (isVerified(member) ? " · Verified" : " · Not verified") : ""}
                  </span>
                </span>
                <span class="detail-actions">
                  <details class="inline-edit">
                    <summary class="small-button">Edit</summary>
                    <form action={orgSetMember.with(org().id)} method="post" class="stack">
                      <input type="hidden" name="personId" value={member.personId} />
                      <MemberFactFields org={org()} member={member} />
                      <button type="submit" class="small">
                        Save
                      </button>
                    </form>
                  </details>
                  <form action={orgRemoveMember.with(org().id, member.personId)} method="post">
                    <button type="submit" class="small danger" aria-label={`Remove ${member.name}`}>
                      Remove
                    </button>
                  </form>
                </span>
              </li>
            )}
          </For>
        </ul>
        <ActionError action={orgSetMember} />
        <ActionError action={orgRemoveMember} />
      </Show>

      <h2>Documents</h2>
      <Show when={org().documents.length > 0} fallback={<p class="muted">No documents are needed for this one.</p>}>
        <ul class="toggle-list">
          <For each={org().documents}>
            {(doc) => (
              <li>
                <span>
                  <span class={doc.received ? "in" : "out"}>{doc.received ? "Received" : "Needed"}</span> ·{" "}
                  {doc.label}
                  <Show when={doc.received}>
                    <span class="muted"> · {doc.received}</span>
                  </Show>
                </span>
                <form action={orgSetDocument.with(org().id, doc.kind, !doc.received)} method="post">
                  <button type="submit" class={doc.received ? "small danger" : "small"}>
                    {doc.received ? "Undo" : "Mark received"}
                  </button>
                </form>
              </li>
            )}
          </For>
        </ul>
        <ActionError action={orgSetDocument} />
      </Show>

      <h2>Accounts</h2>
      <Show when={org().accounts.length > 0} fallback={<p class="muted">No accounts yet.</p>}>
        <div class="account-list">
          <For each={org().accounts}>
            {(account) => (
              <section class={{ card: true, "account-row": true, frozen: account.status === "FROZEN" }}>
                <div class="account-main">
                  <p class="eyebrow">
                    {account.product} · {account.status}
                  </p>
                  <h3>{account.nickname ?? account.product}</h3>
                  <p class="muted">{account.number}</p>
                </div>
                <dl class="balances">
                  <div>
                    <dt>Current balance</dt>
                    <dd class="money">{formatUsd(account.balance)}</dd>
                  </div>
                  <div>
                    <dt>Available</dt>
                    <dd class="money">{formatUsd(account.available)}</dd>
                  </div>
                </dl>
              </section>
            )}
          </For>
        </div>
      </Show>

      <Show when={org().decided.length > 0}>
        <h2>Recent second-signer decisions</h2>
        <ul class="plain attempts">
          <For each={org().decided}>
            {(request) => (
              <li>
                <span class={request.status === "APPROVED" ? "in" : "out"}>{request.statusLabel}</span> ·{" "}
                {request.kind} of {formatUsd(request.amount)} · asked by {request.requestedBy}
                {request.decidedBy ? ` · ${request.decidedBy}` : ""}
                {request.decidedAt ? ` · ${request.decidedAt}` : ""}
              </li>
            )}
          </For>
        </ul>
      </Show>

      <Dialog title="Deposit or withdraw cash" {...dialog("cash")}>
        <BankForm action={orgCash.with(org().id)} submitLabel="Post" onDone={finished}>
          <OrgAccountSelect name="accountId" label="Account" accounts={openAccounts()} />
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
          <SignerSelect signers={signers()} isVerified={isVerified} note="Needed for a withdrawal." />
          <MemoInput />
        </BankForm>
      </Dialog>

      <Dialog title="Transfer between accounts" {...dialog("transfer")}>
        <BankForm action={orgTransfer.with(org().id)} submitLabel="Transfer" onDone={finished}>
          <div class="row">
            <OrgAccountSelect name="fromAccountId" label="From" accounts={openAccounts()} />
            <OrgAccountSelect name="toAccountId" label="To" accounts={openAccounts()} />
          </div>
          <SignerSelect signers={signers()} isVerified={isVerified} />
          <AmountInput />
          <MemoInput value="Transfer" />
        </BankForm>
      </Dialog>

      <Dialog title="Open an account" {...dialog("open")}>
        <Show
          when={org().missing.length === 0}
          fallback={<p class="muted">Finish the checklist first: {org().missing.join("; ")}.</p>}
        >
          <p class="muted">
            Opens in your branch, owned by {org().legalName}. Its signers can use it, and see it online.
          </p>
          <BankForm action={orgOpenAccount.with(org().id)} submitLabel="Open account" onDone={close}>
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
        </Show>
      </Dialog>

      <Dialog title="Freeze or unfreeze" {...dialog("freeze")}>
        <p class="muted">A frozen account keeps its money but takes no deposits, withdrawals, or transfers.</p>
        <ul class="toggle-list">
          <For each={liveAccounts()}>
            {(account) => (
              <li>
                <span>
                  <strong>{account.nickname ?? account.product}</strong>
                  <span class="muted"> · {account.number} · {account.status === "FROZEN" ? "Frozen" : "Open"}</span>
                </span>
                <form action={orgSetFrozen.with(org().id, account.id, account.status !== "FROZEN")} method="post">
                  <button type="submit" class={account.status === "FROZEN" ? undefined : "danger"}>
                    {account.status === "FROZEN" ? "Unfreeze" : "Freeze"}
                  </button>
                </form>
              </li>
            )}
          </For>
        </ul>
        <ActionError action={orgSetFrozen} />
      </Dialog>

      <Dialog title="Export transactions" {...dialog("export")}>
        <form
          method="get"
          action={`/api/staff/organizations/${org().id}/transactions`}
          class="stack"
          onSubmit={() => queueMicrotask(close)}
        >
          <fieldset class="choices">
            <legend>Accounts</legend>
            <For each={org().accounts}>
              {(account) => (
                <label class="check">
                  <input type="checkbox" name="account" value={account.id} checked />
                  {account.nickname ?? account.product} · {account.number}
                </label>
              )}
            </For>
          </fieldset>
          <button type="submit">Download CSV</button>
        </form>
      </Dialog>

      <Dialog title="Second-signer limit" {...dialog("limit")}>
        <p class="muted">
          Withdrawals and transfers above the limit wait for a second signer. A transfer can be approved online; a
          cash withdrawal is approved at the counter.
        </p>
        <BankForm action={orgSetLimit.with(org().id)} submitLabel="Save limit" onDone={close}>
          <label class="check">
            <input type="checkbox" name="dualApproval" checked={org().dualApproval !== null} />
            Require a second signer
          </label>
          <label>
            Above this amount
            <input
              name="limit"
              inputmode="decimal"
              placeholder="5000.00"
              value={org().dualApprovalCents ? (Number(org().dualApprovalCents) / 100).toFixed(2) : ""}
            />
          </label>
        </BankForm>
      </Dialog>

      <Dialog title="Add a person" {...dialog("member")}>
        <p class="muted">Add them as a member first if they are new to the bank.</p>
        <BankForm action={orgSetMember.with(org().id)} submitLabel="Add" onDone={close}>
          <PersonSearch exclude={org().members.map((member) => member.personId)} />
          <MemberFactFields org={org()} />
        </BankForm>
      </Dialog>
    </main>
  );
}

function MemberFactFields(props: { org: Organization; member?: Member }) {
  return (
    <>
      <label>
        Title
        <input name="title" maxlength={60} value={props.member?.title ?? ""} placeholder="Treasurer" />
      </label>
      <fieldset class="choices inline">
        <legend>Roles</legend>
        <label class="check">
          <input type="checkbox" name="isSigner" value="yes" checked={props.member?.isSigner ?? true} />
          Signer
        </label>
        <Show when={props.org.rules.needsController}>
          <label class="check">
            <input type="checkbox" name="isController" value="yes" checked={props.member?.isController ?? false} />
            Controlling person
          </label>
        </Show>
      </fieldset>
      <Show when={props.org.rules.hasOwners}>
        <label>
          Ownership, whole percent (blank if none)
          <input
            name="ownershipPercent"
            inputmode="numeric"
            pattern="\d{1,3}"
            value={props.member?.ownershipPercent ?? ""}
          />
        </label>
      </Show>
    </>
  );
}

function SignerSelect(props: { signers: Member[]; isVerified: (member: Member) => boolean; note?: string }) {
  return (
    <label>
      Signer at the counter{props.note ? ` (${props.note.toLowerCase().replace(/\.$/, "")})` : ""}
      <select name="signerId">
        <For each={props.signers}>
          {(member) => (
            <option value={member.personId}>
              {member.name} · {props.isVerified(member) ? "verified" : "not verified"}
            </option>
          )}
        </For>
      </select>
    </label>
  );
}

function DecisionForm(props: {
  org: Organization;
  requestId: string;
  decision: "approve" | "decline";
  signers: Member[];
  isVerified: (member: Member) => boolean;
}) {
  return (
    <form action={orgDecidePayment.with(props.org.id, props.requestId, props.decision)} method="post" class="decide">
      <select name="signerId" aria-label={props.decision === "approve" ? "Approving signer" : "Declining signer"}>
        <For each={props.signers}>
          {(member) => (
            <option value={member.personId}>
              {member.name}
              {props.isVerified(member) ? "" : " (not verified)"}
            </option>
          )}
        </For>
      </select>
      <button type="submit" class={props.decision === "approve" ? "small" : "small danger"} disabled={props.signers.length === 0}>
        {props.decision === "approve" ? "Approve" : "Decline"}
      </button>
    </form>
  );
}

function OrgAccountSelect(props: { name: string; label: string; accounts: Organization["accounts"] }) {
  return (
    <label>
      {props.label}
      <select name={props.name} required>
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
