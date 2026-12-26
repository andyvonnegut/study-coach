"use client";

import { useState } from "react";

type Target = { title: string; href: string };
const options = ["5 min", "15 min", "30 min", "Evening"] as const;
type Duration = typeof options[number];

export function timeBlocks(duration: Duration, tasks: Target[], practice?: Target) {
  const focus = tasks[0] ?? practice ?? { title: "Choose a lesson", href: "/lessons" };
  const next = tasks[1] ?? (tasks.length ? practice : undefined);
  const check = { title: "Check homework and hand-ins", href: "/homework" };
  const start = tasks.length ? "Work on the first unfinished part" : "Try a few questions, then pause";
  switch (duration) {
    case "5 min":
      return [{ minutes: 5, target: practice ?? focus, tip: practice ? "Try up to three questions, then pause" : start }];
    case "15 min":
      return [{ minutes: 12, target: focus, tip: start }, { minutes: 3, target: check, tip: "Check what still needs turning in" }];
    case "30 min":
      return [{ minutes: 20, target: focus, tip: start }, { minutes: 10, target: next ?? check, tip: next ? "Make a start on this next" : "Check your submissions and plan tomorrow" }];
    case "Evening":
      return [
        { minutes: 25, target: focus, tip: start },
        ...(next ? [{ minutes: 15, target: next, tip: "After a break, move on to this" }] : []),
        { minutes: 5, target: check, tip: "Check submissions and pack for tomorrow" },
      ];
  }
}

export function TimePlan({ tasks, practice }: { tasks: Target[]; practice?: Target }) {
  const [duration, choose] = useState<Duration | null>(null);
  return (
    <div className="mt-3">
      <div role="group" aria-label="Plan my time" className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button type="button" key={option} aria-pressed={duration === option}
            onClick={() => choose(option === duration ? null : option)}
            className="grow rounded-xl border border-stone-200 px-2 py-2 text-sm font-medium hover:bg-stone-50 aria-pressed:border-indigo-600 aria-pressed:bg-indigo-50 aria-pressed:text-indigo-800">
            {option}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {duration && (
          <ol className="mt-3 space-y-2 rounded-xl bg-stone-50 p-3 text-sm">
            {timeBlocks(duration, tasks, practice).map(({ minutes, target, tip }) => (
              <li key={tip}>
                <p className="text-stone-600">{minutes} min · {tip}</p>
                <a href={target.href} className="wrap-anywhere font-medium text-indigo-700 underline">{target.title} →</a>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
