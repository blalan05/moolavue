import { createEffect, type ParentProps } from "solid-js";

export function Dialog(
  props: ParentProps<{
    open: boolean;
    title: string;
    onClose: () => void;
  }>,
) {
  let dialog!: HTMLDialogElement;
  createEffect(
    () => props.open,
    (open) => {
      if (open && !dialog.open) dialog.showModal();
      if (!open && dialog.open) dialog.close();
    },
  );

  return (
    <dialog ref={(el) => (dialog = el)} class="dialog" onClose={() => props.open && props.onClose()}>
      <div class="dialog-head">
        <h2>{props.title}</h2>
        <button type="button" class="icon-button" aria-label="Close" onClick={() => props.onClose()}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
        </button>
      </div>
      {props.children}
    </dialog>
  );
}
