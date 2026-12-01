import { Title } from "@solidjs/meta";

import { BankForm } from "../../../components/BankForm";
import { AddressFields, ContactFields, PersonFields } from "../../../components/StaffFields";
import { createNewMember } from "../../../lib/staff";

export default function NewMember() {
  return (
    <main class="wrap narrow">
      <Title>New member - Staff desk</Title>
      <p class="eyebrow">
        <a href="/staff">Members</a> · New member
      </p>
      <h1>New member</h1>
      <p class="muted">
        Check a photo ID before you add someone. After saving, open their accounts from the Actions menu on their page.
      </p>
      <BankForm action={createNewMember} submitLabel="Add member">
        <PersonFields />
        <ContactFields />
        <h2>Home address</h2>
        <AddressFields />
      </BankForm>
    </main>
  );
}
