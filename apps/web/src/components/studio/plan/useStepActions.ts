import type {
  StudioPlanPart,
  StudioPlanPartStatus,
  StudioPlanStatus,
  StudioPlanStep,
} from "@t3tools/contracts/studioPlan";
import {
  Check,
  CircleQuestionMark,
  type LucideIcon,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  PencilLine,
  Play,
  RotateCcw,
} from "lucide-react";

import { usePlanContext } from "./planContext";
import { inReview, stateOf } from "./planModel";
import { changeRequest, howToRequest, makeRequest, resumeRequest } from "./planRequests";

export interface StepAction {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly run: () => void;
}

/** What can be done with a step or one of its parts, with the most likely first. */
export function useStepActions(step: StudioPlanStep, part?: StudioPlanPart) {
  const { plan, chats, progress, onAsk, onAskNewChat, onEdit, onLeaveOut, onOpenChat } =
    usePlanContext();
  const { id, byUser, threadId } = step;
  const state = plan.notNeeded?.some((other) => other.id === id)
    ? "notNeeded"
    : stateOf(step, part?.status ?? step.status, chats, progress.isBehind(step));
  const chat = threadId && chats.has(threadId) ? threadId : undefined;

  const actions: StepAction[] = [];
  const add = (label: string, icon: LucideIcon, run: (() => void) | undefined) => {
    if (run) actions.push({ label, icon, run });
  };
  const ask = (text: string) => onAsk && (() => onAsk(text));
  /** What is about work that a chat began goes to that chat. */
  const askChat = (text: string) => (chat ? onAsk && (() => onOpenChat(chat, text)) : ask(text));
  const setPart = (name: string, status: StudioPlanPartStatus) =>
    onEdit && (() => onEdit({ steps: [{ id, parts: [{ name, status }] }] }));
  const setTo = (status: StudioPlanStatus) =>
    part ? setPart(part.name, status) : onEdit && (() => onEdit({ steps: [{ id, status }] }));
  const approve = () => {
    const waiting = inReview(step);
    if (part || waiting.length === 0) return setTo("done");
    return (
      onEdit &&
      (() =>
        onEdit({
          steps: [{ id, parts: waiting.map(({ name }) => ({ name, status: "done" as const })) }],
        }))
    );
  };
  const openChat = () => chat && (() => onOpenChat(chat));

  switch (state) {
    case "todo":
    case "missing":
      if (byUser) add("Show me how", CircleQuestionMark, ask(howToRequest(plan, step)));
      else {
        add("Start", Play, ask(makeRequest(plan, step, part)));
        add(
          "Start in a new chat",
          MessageSquarePlus,
          onAskNewChat && (() => onAskNewChat(makeRequest(plan, step, part))),
        );
      }
      add("Mark as done", Check, setTo("done"));
      add(
        "Out of scope",
        Minus,
        part ? setPart(part.name, "notNeeded") : onLeaveOut && (() => onLeaveOut(step)),
      );
      break;
    case "paused":
      add("Resume", Play, askChat(resumeRequest(plan, step, part)));
      add("Open the chat", MessageSquare, openChat());
      add("Mark as done", Check, setTo("done"));
      add("Reopen", RotateCcw, setTo("todo"));
      break;
    case "making":
      add("Open the chat", MessageSquare, openChat());
      add("Mark as done", Check, setTo("done"));
      break;
    case "review":
      add("Approve", Check, approve());
      add("Request changes", PencilLine, askChat(changeRequest(plan, step, part)));
      add("Open the chat", MessageSquare, openChat());
      break;
    case "done":
      if (!byUser) add("Request changes", PencilLine, askChat(changeRequest(plan, step, part)));
      add("Open the chat", MessageSquare, openChat());
      add("Reopen", RotateCcw, setTo("todo"));
      break;
    case "notNeeded":
      add("Back in scope", RotateCcw, setTo("todo"));
      break;
  }
  return { state, actions };
}
