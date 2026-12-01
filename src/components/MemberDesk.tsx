import { Show, createContext, useContext } from "solid-js";

import type { getStaffPerson } from "../lib/staff";

export type Person = Awaited<ReturnType<typeof getStaffPerson>>;
export type Account = Person["accounts"][number];

export type ActionName =
  | "cash"
  | "transfer"
  | "open"
  | "child"
  | "owner"
  | "freeze"
  | "export"
  | "login"
  | "password"
  | "household"
  | "verify"
  | "security";

/** The account an action starts on; `side` picks the transfer end it fills. */
export type Focus = { accountId: string; side?: "from" | "to" };

export const MemberDesk = createContext<{
  person: () => Person;
  choose: (name: ActionName, focus?: Focus) => void;
}>();

export function useMemberDesk() {
  const desk = useContext(MemberDesk);
  if (!desk) throw new Error("useMemberDesk needs the member page layout.");
  return desk;
}

export function MenuItem(props: { disabled?: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" role="menuitem" class="menu-item" disabled={props.disabled} onClick={() => props.onClick()}>
      {props.children}
    </button>
  );
}

export function accountHref(memberId: string, accountId: string) {
  return `/staff/people/${memberId}/accounts/${accountId}`;
}

export function AccountMenu(props: { account: Account; showView?: boolean }) {
  const desk = useMemberDesk();
  let menu!: HTMLDetailsElement;
  const open = () => props.account.status === "OPEN";
  const others = () =>
    desk
      .person()
      .accounts.filter(
        (account) =>
          account.id !== props.account.id &&
          account.status === "OPEN" &&
          account.organization?.id === props.account.organization?.id,
      );
  const choose = (name: ActionName, side?: Focus["side"]) => {
    menu.open = false;
    desk.choose(name, { accountId: props.account.id, side });
  };

  return (
    <details class="menu actions" ref={(el) => (menu = el)}>
      <summary class="menu-button secondary" aria-label={`Actions for ${props.account.nickname ?? props.account.product}`}>
        Actions
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
      </summary>
      <div class="menu-panel menu-list" role="menu">
        <Show when={props.showView}>
          <a role="menuitem" class="menu-item" href={accountHref(desk.person().id, props.account.id)}>
            View account and activity
          </a>
        </Show>
        <p class="menu-heading">Money</p>
        <MenuItem disabled={!open()} onClick={() => choose("cash")}>
          Deposit or withdraw cash
        </MenuItem>
        <MenuItem disabled={!open() || !props.account.canDebit || others().length === 0} onClick={() => choose("transfer", "from")}>
          Transfer out of this account
        </MenuItem>
        <MenuItem
          disabled={!open() || !others().some((account) => account.canDebit)}
          onClick={() => choose("transfer", "to")}
        >
          Transfer into this account
        </MenuItem>
        <p class="menu-heading">Account</p>
        <MenuItem
          disabled={props.account.status === "CLOSED" || !!props.account.organization}
          onClick={() => choose("owner")}
        >
          Add a co-owner
        </MenuItem>
        <MenuItem disabled={props.account.status === "CLOSED"} onClick={() => choose("freeze")}>
          {props.account.status === "FROZEN" ? "Unfreeze" : "Freeze"}
        </MenuItem>
        <MenuItem onClick={() => choose("export")}>Export transactions</MenuItem>
      </div>
    </details>
  );
}
