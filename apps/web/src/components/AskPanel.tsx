import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Id, Meeting } from "@meetai/core";
import { ask } from "../api.ts";
import { AnswerCard } from "./AnswerCard.tsx";
import { Button, Problem } from "./ui.tsx";

const EXAMPLES = ["What will the remote control cost?", "Which features were dropped, and why?", "What should the marketing expert do next?"];

type Props = {
  project: Id;
  /** The meeting on screen, which a question can be limited to. */
  open: Meeting | undefined;
  /** False until there is something to answer from. */
  ready: boolean;
  maxChars: number;
  examples: boolean;
};

export function AskPanel({ project, open, ready, maxChars, examples }: Props) {
  const [question, setQuestion] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const request = useMutation({
    mutationFn: (text: string) => ask(project, { question: text, ...(onlyOpen && open ? { meetingId: open.id } : {}) }),
  });

  const submit = (text: string) => {
    if (text.trim() && !request.isPending) request.mutate(text.trim());
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit(question);
  };

  return (
    <section aria-label="Ask a question">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit(question);
        }}
      >
        <label htmlFor="question" className="font-bold">
          Your question
        </label>
        <textarea
          id="question"
          ref={field}
          rows={2}
          value={question}
          maxLength={maxChars}
          disabled={!ready}
          placeholder={ready ? "What did we decide about…" : "Needs a processed meeting first"}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={onKeyDown}
          className="mt-2 block w-full resize-none rounded-md border border-rule bg-paper p-3 placeholder:text-soft disabled:opacity-60"
        />
        <div className="mt-2 flex items-start justify-between gap-3">
          {open ? (
            <label className="flex items-start gap-2 py-2 text-sm text-soft">
              <input type="checkbox" checked={onlyOpen} onChange={(event) => setOnlyOpen(event.target.checked)} className="mt-0.5 accent-carbon" />
              Only in “{open.title}”
            </label>
          ) : (
            <span />
          )}
          <Button type="submit" disabled={!ready || !question.trim() || request.isPending}>
            Ask
          </Button>
        </div>
      </form>

      {examples && ready && request.isIdle && (
        <ul className="mt-2 space-y-0.5">
          {EXAMPLES.map((example) => (
            <li key={example}>
              <button
                type="button"
                className="-ml-2 rounded-md px-2 py-1 text-left text-carbon hover:bg-carbon-wash"
                onClick={() => {
                  setQuestion(example);
                  submit(example);
                  field.current?.focus();
                }}
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div aria-live="polite" className="mt-4 empty:hidden">
        {request.isPending && <Working />}
        {request.isError && <Problem error={request.error} retry={() => request.mutate(request.variables)} />}
        {request.isSuccess && <AnswerCard project={project} question={request.variables} response={request.data} />}
      </div>
    </section>
  );
}

/** The server sends nothing until the answer is complete, so all there is to show is how long it has been. */
function Working() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="text-soft">
      Searching the meetings and writing an answer… <span className="font-mono">{seconds} s</span>
    </p>
  );
}
