import { For } from "solid-js";

import { MIN_QUESTIONS, SECURITY_QUESTIONS } from "../domain/verification";

const ROWS = 3;

// Three question rows; the first MIN_QUESTIONS are required. Saving replaces
// every stored answer, so rows start blank rather than showing old answers.
export function SecurityQuestionFields(props: { current: string[] }) {
  const defaultFor = (row: number) => props.current[row] ?? SECURITY_QUESTIONS[row]!.id;

  return (
    <div class="question-rows">
      <For each={Array.from({ length: ROWS }, (_, row) => row)}>
        {(row) => (
          <div class="row">
            <label>
              Question {row + 1}
              {row >= MIN_QUESTIONS ? " (optional)" : ""}
              <select name={`question${row}`}>
                <For each={SECURITY_QUESTIONS}>
                  {(question) => (
                    <option value={question.id} selected={defaultFor(row) === question.id}>
                      {question.text}
                    </option>
                  )}
                </For>
              </select>
            </label>
            <label>
              Answer
              <input
                name={`answer${row}`}
                autocomplete="off"
                maxlength={80}
                required={row < MIN_QUESTIONS}
              />
            </label>
          </div>
        )}
      </For>
    </div>
  );
}
