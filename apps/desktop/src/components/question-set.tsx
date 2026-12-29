import { IconArrowLeft, IconChevronRight } from "@tabler/icons-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import type { QuestionSet } from "@/contracts/QuestionSet";
import { joinAnswers, keepProgress, progressOf, type SetProgress, splitAnswers, valueOf } from "@/lib/questionSet";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

/** A second tap meant for the last question must not answer the next one. */
const SETTLE = 400;

interface Props {
  card: string;
  set: QuestionSet;
  onAnswer(answer: string): void;
  onLater(): void;
}

/** Several questions on one card, one at a time. All the answers go to the agent together, with the last one. */
export function QuestionSetForm({ card, set: { from, questions }, onAnswer, onLater }: Props) {
  const [progress, setProgress] = useState(() => progressOf(card, { questions }));
  const { at } = progress;
  const [back, setBack] = useState(false);
  const last = questions.length - 1;
  const value = (index: number, now = progress) => valueOf(now, index);
  const keep = (now: SetProgress) => { keepProgress(card, now); setProgress(now); };
  const missing = (now: SetProgress) => questions.findIndex((_, index) => value(index, now) === null);

  const shown = useRef({ at, since: -SETTLE });
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shown.current.at === at) return;
    shown.current = { at, since: performance.now() };
    // The button that was pressed is gone, and the keyboard goes on from the next question.
    body.current?.focus({ preventScroll: true });
  }, [at]);

  const go = (to: number, now = progress) => { setBack(to < now.at); keep({ ...now, at: to }); };
  const next = (now: SetProgress) => {
    if (now.at < last) return go(now.at + 1, now);
    const left = missing(now);
    if (left >= 0) return go(left, now);
    keep(now);
    onAnswer(joinAnswers({ questions }, questions.map((_, index) => value(index, now) ?? "")));
  };
  const pick = (option: string) => next({
    ...progress,
    picked: progress.picked.map((old, index) => index === at ? option : old),
    written: progress.written.map((old, index) => index === at ? "" : old),
  });
  const leave = () => onAnswer(joinAnswers({ questions }, questions.map(({ recommended }, index) =>
    value(index) ?? (recommended ? `${recommended} (your recommendation)` : "You choose"))));
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.target instanceof HTMLInputElement) return;
    const option = /^[1-9]$/.test(event.key) && questions[at]?.options[Number(event.key) - 1];
    if (!option) return;
    event.preventDefault();
    pick(option);
  };
  const sends = at === last && questions.every((_, index) => index === at || value(index) !== null);

  return (
    <div ref={body} tabIndex={-1} className="flex min-w-0 flex-col gap-1 text-sm outline-none" onKeyDown={onKey}
      onClickCapture={(event) => { if (event.detail > 0 && performance.now() - shown.current.since < SETTLE) event.stopPropagation(); }}>
      {from && <p className="text-xs text-muted-foreground wrap-anywhere">{from}</p>}
      <div className="flex items-center gap-1.5">
        {questions.map((_, index) => (
          <button key={index} type="button" aria-label={`Question ${index + 1}${value(index) === null ? "" : ", answered"}`} aria-current={index === at ? "step" : undefined}
            className="group/step flex h-7 flex-1 items-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/30 pointer-coarse:h-10" onClick={() => go(index)}>
            <span className={cn("h-1.5 w-full rounded-full transition-colors", index === at ? "bg-primary ring-2 ring-primary/25" : value(index) !== null ? "bg-primary/50" : "bg-foreground/15 group-hover/step:bg-foreground/25")} />
          </button>
        ))}
        <span role="status" className="min-w-11 text-right text-xs text-muted-foreground tabular-nums">{at + 1} of {questions.length}</span>
      </div>
      {/* All of them share one place, so the card keeps its height from the first to the last. */}
      <div className="grid *:col-start-1 *:row-start-1">
        {questions.map(({ question, options, recommended }, index) => {
          const now = index === at;
          return (
            <div key={index} role="group" aria-label={question} aria-hidden={!now} inert={!now}
              className={cn("flex min-w-0 flex-col gap-2", now ? cn("motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in", back ? "motion-safe:slide-in-from-left-4" : "motion-safe:slide-in-from-right-4") : "invisible")}>
              <p className="text-[0.9375rem] font-medium whitespace-pre-wrap wrap-anywhere">{question}</p>
              {options.map((option, place) => (
                <Button key={option} variant="outline" aria-pressed={progress.picked[index] === option && !progress.written[index]?.trim()}
                  className="h-auto w-full justify-start gap-3 py-2 text-left font-normal whitespace-normal wrap-anywhere aria-pressed:border-primary/60 aria-pressed:bg-primary/15" onClick={() => pick(option)}>
                  <span className="w-3 shrink-0 text-xs text-muted-foreground" aria-hidden>{place + 1}</span>
                  <span className="flex min-w-0 flex-wrap items-baseline gap-x-3"><span>{option}</span>
                    {option === recommended && <span className="text-xs font-medium whitespace-nowrap text-teal-700 dark:text-teal-300">Recommended</span>}</span>
                </Button>
              ))}
              <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (value(at) !== null) next(progress); }}>
                <Input aria-label="Your answer" className="pointer-coarse:h-10" placeholder={options.length > 0 ? "Or write your own answer" : "Your answer"} value={progress.written[index]}
                  onChange={(event) => keep({ ...progress, written: progress.written.map((old, place) => place === index ? event.target.value : old) })} />
                <Button type="submit" className="min-w-16" disabled={value(index) === null}>{sends ? "Send" : "Next"}</Button>
              </form>
            </div>
          );
        })}
      </div>
      <Button variant="ghost" size="xs" className="-ml-2.5 self-start text-muted-foreground" title="The agent gets what you have answered and goes by its own recommendation for the others" onClick={leave}>
        {questions.some((_, index) => value(index) !== null) ? "Let the agent choose the rest" : "Let the agent choose all"}
      </Button>
      <div className="mt-1 flex min-h-8 items-center pointer-coarse:min-h-10">
        {at > 0 && <Button variant="outline" onClick={() => go(at - 1)}><IconArrowLeft data-icon="inline-start" />Back</Button>}
        <Button variant="ghost" className="-mr-2 ml-auto text-muted-foreground" title="The questions stay open, and so does the chat" onClick={onLater}>Answer later</Button>
      </div>
    </div>
  );
}

/** What was answered on such a card. Null when the answer does not follow its questions. */
export function AnsweredSet({ set, answer }: { set: QuestionSet; answer: string }) {
  const answers = splitAnswers(set, answer);
  if (!answers) return null;
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-1 pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">{set.from && <span className="block text-xs text-muted-foreground wrap-anywhere">{set.from}</span>}You answered {set.questions.length} questions</span>
        <IconChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
      </summary>
      <dl className="mt-2 flex flex-col gap-2 wrap-anywhere">
        {set.questions.map(({ question }, index) => <div key={index}><dt className="text-xs text-muted-foreground">{question}</dt><dd className="whitespace-pre-wrap">{answers[index]}</dd></div>)}
      </dl>
    </details>
  );
}
