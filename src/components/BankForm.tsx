import { useSubmissions, type FormAction } from "@solidjs/router";
import { createEffect, createSignal, createUniqueId, Show, createMemo, type ParentProps } from "solid-js";

type AnyAction = FormAction<any, any, any> & { base: string };

export function BankForm(
  props: ParentProps<{
    action: FormAction<any, any, any>;
    submitLabel: string;
    onDone?: (result: any) => void;
  }>,
) {
  const [key, setKey] = createSignal(`moola-${createUniqueId()}`);
  let form!: HTMLFormElement;
  const submissions = useSubmissions({
    get base() {
      return (props.action as AnyAction).base;
    },
  } as AnyAction);
  createEffect(
    () => submissions.at(-1)?.result,
    (result) => {
      if (!result || !props.onDone) return;
      form.reset();
      setKey(crypto.randomUUID());
      props.onDone(result);
    },
  );
  const message = createMemo(() => {
    const current = submissions.at(-1);
    const error = current?.error;
    if (!error) return "";
    return error instanceof Error ? error.message : "That did not go through.";
  });

  return (
    <form
      ref={(el) => (form = el)}
      action={props.action as unknown as FormAction<[FormData], void>}
      method="post"
      onSubmit={() => queueMicrotask(() => setKey(crypto.randomUUID()))}
    >
      <input type="hidden" name="idempotencyKey" value={key()} />
      {props.children}
      <Show when={message()}>
        <p class="form-error">{message()}</p>
      </Show>
      <button type="submit">{props.submitLabel}</button>
    </form>
  );
}

export function ActionError(props: { action: FormAction<any, any, any> }) {
  const submissions = useSubmissions({
    get base() {
      return (props.action as AnyAction).base;
    },
  } as AnyAction);
  const message = createMemo(() => {
    const current = submissions.at(-1);
    const error = current?.error;
    if (!error) return "";
    return error instanceof Error ? error.message : "That did not go through.";
  });
  return (
    <Show when={message()}>
      <p class="form-error">{message()}</p>
    </Show>
  );
}
