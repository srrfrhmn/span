import { Check, Flame, ListChecks, X } from "lucide-react";
import { memo, useState } from "react";
import type { Habit } from "../lib/ipc";
import { useApp } from "../state/store";

const MAX_STEPS = 10;

interface HabitRowProps {
  habit: Habit;
  done: boolean;
  /** The ticked subtasks of the day. */
  checkedSteps: number[];
  priorStreak: number;
  week: { day: string; label: string }[];
  priorDays?: Set<string>;
}

/**
 * One habit on the Today page. A habit with subtasks opens its list when
 * tapped: it is checked in when all of its subtasks are ticked.
 */
export const HabitRow = memo(function HabitRow({
  habit,
  done,
  checkedSteps,
  priorStreak,
  week,
  priorDays,
}: HabitRowProps) {
  const streak = priorStreak + Number(done);
  const toggle = useApp((state) => state.toggle);
  const toggleStep = useApp((state) => state.toggleStep);
  const addStep = useApp((state) => state.addStep);
  const renameStep = useApp((state) => state.renameStep);
  const deleteStep = useApp((state) => state.deleteStep);
  // Null until the user opens or closes the list: then it is open while the habit is not complete.
  const [open, setOpen] = useState<boolean | null>(null);
  const [editing, setEditing] = useState(false);
  const [newStep, setNewStep] = useState("");
  const [drafts, setDrafts] = useState<Record<number, string>>({});

  const steps = habit.steps;
  const hasSteps = steps.length > 0;
  const ticked = steps.filter((step) => checkedSteps.includes(step.id)).length;
  const expanded = editing || (hasSteps && (open ?? !done));

  const clearDraft = (id: number) =>
    setDrafts((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });

  const commitName = async (id: number) => {
    const draft = drafts[id];
    const step = steps.find((entry) => entry.id === id);
    if (draft === undefined || !step) return;
    if (draft.trim() && draft.trim() !== step.name) {
      try {
        await renameStep(id, draft);
      } catch {
        // the store surfaces the error
      }
    }
    clearDraft(id);
  };

  const submitStep = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newStep.trim();
    if (!name) return;
    try {
      await addStep(habit.id, name);
      setNewStep("");
    } catch {
      // the store surfaces the error
    }
  };

  const stopEditing = () => {
    setEditing(false);
    setNewStep("");
    setDrafts({});
  };

  const label = hasSteps
    ? `${habit.name}, ${ticked} of ${steps.length} subtasks complete`
    : `${habit.name}, ${done ? "completed" : "not completed"}`;

  return (
    <div className={`habit-item ${expanded ? "is-open" : ""} ${editing ? "is-editing" : ""}`}>
      <div className="habit-item__head">
        <button
          type="button"
          className={`habit-row ${done ? "is-done" : ""}`}
          onClick={hasSteps ? () => setOpen(!expanded) : () => void toggle(habit.id)}
          aria-pressed={hasSteps ? undefined : done}
          aria-expanded={hasSteps ? expanded : undefined}
          aria-label={label}
        >
          <span className="habit-row__check" aria-hidden>
            <Check size={15} strokeWidth={2.6} />
          </span>

          <span className="habit-row__body">
            <span className="habit-row__name">{habit.name}</span>
            <span className="habit-row__meta">
              {hasSteps ? (
                <span className="habit-row__progress">
                  {ticked}/{steps.length}
                </span>
              ) : null}
              <span className="habit-row__dots" aria-hidden>
                {week.map((day, index) => (
                  <span
                    key={day.day}
                    className={`habit-dot ${(index === week.length - 1 ? done : priorDays?.has(day.day)) ? "is-done" : ""}`}
                    title={day.label}
                  />
                ))}
              </span>
              <span className="habit-row__streak">
                <Flame size={12} />
                {streak > 0 ? `${streak}d` : "—"}
              </span>
            </span>
          </span>
        </button>

        <button
          type="button"
          className="icon-btn habit-item__edit"
          aria-label={`Edit the subtasks of ${habit.name}`}
          aria-pressed={editing}
          title="Edit subtasks"
          onClick={() => (editing ? stopEditing() : setEditing(true))}
        >
          <ListChecks size={15} />
        </button>
      </div>

      {expanded ? (
        <div className="habit-steps">
          {editing && !hasSteps ? (
            <p className="habit-steps__hint">
              Add subtasks. The habit is complete when all of its subtasks are complete.
            </p>
          ) : null}

          {hasSteps ? (
            <ul className="step-list">
              {steps.map((step) => {
                const isTicked = checkedSteps.includes(step.id);
                return (
                  <li key={step.id}>
                    {editing ? (
                      <div className="step-edit">
                        <input
                          value={drafts[step.id] ?? step.name}
                          maxLength={80}
                          aria-label={`Rename ${step.name}`}
                          onChange={(event) =>
                            setDrafts((current) => ({ ...current, [step.id]: event.target.value }))
                          }
                          onBlur={() => void commitName(step.id)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.currentTarget.blur();
                            if (event.key === "Escape") clearDraft(step.id);
                          }}
                        />
                        <button
                          type="button"
                          className="icon-btn danger"
                          aria-label={`Delete ${step.name}`}
                          title="Delete subtask"
                          onClick={() => void deleteStep(step.id)}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={`step-row ${isTicked ? "is-done" : ""}`}
                        aria-pressed={isTicked}
                        onClick={() => void toggleStep(habit.id, step.id)}
                      >
                        <span className="step-row__check" aria-hidden>
                          <Check size={12} strokeWidth={3} />
                        </span>
                        <span className="step-row__name">{step.name}</span>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}

          {editing ? (
            <form className="add-step" onSubmit={(event) => void submitStep(event)}>
              {steps.length < MAX_STEPS ? (
                <>
                  <input
                    autoFocus
                    value={newStep}
                    maxLength={80}
                    placeholder="Subtask name"
                    aria-label={`New subtask of ${habit.name}`}
                    onChange={(event) => setNewStep(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") stopEditing();
                    }}
                  />
                  <button className="btn primary small" type="submit" disabled={!newStep.trim()}>
                    Add
                  </button>
                </>
              ) : (
                <span className="add-step__full">You have the maximum of 10 subtasks.</span>
              )}
              <button type="button" className="btn ghost small" onClick={stopEditing}>
                Done
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
