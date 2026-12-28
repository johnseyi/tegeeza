"use client";

import { useActionState } from "react";

import { type ActionState, idleState } from "@/lib/action-state";

export type FormState = ActionState & { values?: Record<string, string> };

/**
 * useActionState with input preservation. React resets uncontrolled form fields after an
 * action completes; when the action fails, the submitted values are kept here (in the
 * browser only) so fields can use them as `defaultValue` and the user doesn't retype
 * everything. Fields named in `exclude` (e.g. passwords) are never kept.
 */
export function useFormAction(
  serverAction: (prev: ActionState, formData: FormData) => Promise<ActionState>,
  exclude: readonly string[] = [],
) {
  return useActionState<FormState, FormData>(async (prev, formData) => {
    const result = await serverAction(prev, formData);
    if (result.status !== "error") return result;
    const values: Record<string, string> = {};
    for (const [key, value] of formData.entries()) {
      if (typeof value === "string" && !exclude.includes(key)) values[key] = value;
    }
    return { ...result, values };
  }, idleState);
}
