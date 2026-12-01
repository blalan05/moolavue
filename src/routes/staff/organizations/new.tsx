import { Title } from "@solidjs/meta";
import { For } from "solid-js";

import { BankForm } from "../../../components/BankForm";
import { AddressFields, ContactFields } from "../../../components/StaffFields";
import { ORGANIZATION_TYPES } from "../../../domain/organizations";
import { createNewOrganization } from "../../../lib/staff";

export default function NewOrganization() {
  return (
    <main class="wrap narrow">
      <Title>New organization - Staff desk</Title>
      <p class="eyebrow">
        <a href="/staff">Members</a> · New organization
      </p>
      <h1>New business or nonprofit</h1>
      <p class="muted">
        After saving, add its people and check off its documents. Accounts open once the checklist is complete.
      </p>
      <BankForm action={createNewOrganization} submitLabel="Add organization">
        <label>
          Kind of organization
          <select name="entityType" required>
            <For each={ORGANIZATION_TYPES}>{(type) => <option value={type.id}>{type.label}</option>}</For>
          </select>
        </label>
        <div class="row">
          <label>
            Legal name
            <input name="legalName" required maxlength={120} autocomplete="off" />
          </label>
          <label>
            Trade name (DBA), if any
            <input name="dbaName" maxlength={120} autocomplete="off" />
          </label>
        </div>
        <div class="row">
          <label>
            EIN, last four
            <input name="einLast4" inputmode="numeric" pattern="\d{4}" maxlength={4} autocomplete="off" />
          </label>
          <label>
            State formed in
            <input name="formationState" maxlength={2} placeholder="WI" autocomplete="off" />
          </label>
        </div>
        <p class="muted">
          Every kind needs an EIN except a sole proprietor, who may use their own Social Security number.
        </p>
        <ContactFields />
        <h2>Business address</h2>
        <AddressFields />
      </BankForm>
    </main>
  );
}
