import { z } from "zod";

/* Commission requests submitted from a published portfolio. The rules are
   pure so the API, the studio and the tests share them. */

export const requestStatuses = ["received", "talking", "accepted", "declined", "done", "archived"] as const;
export type RequestStatus = (typeof requestStatuses)[number];

/** Allowed status changes. Archived requests can be restored to any state;
    declined and finished requests can reopen a conversation. */
export const requestTransitions: Record<RequestStatus, readonly RequestStatus[]> = {
  received: ["talking", "accepted", "declined", "archived"],
  talking: ["received", "accepted", "declined", "archived"],
  accepted: ["talking", "done", "declined", "archived"],
  declined: ["talking", "archived"],
  done: ["accepted", "archived"],
  archived: ["received", "talking", "accepted", "declined", "done"],
};
export const canMoveRequest = (from: RequestStatus, to: RequestStatus) =>
  from === to || requestTransitions[from].includes(to);

export type CommissionStatus = "open" | "waitlist" | "closed";
const openness: Record<CommissionStatus, number> = { closed: 0, waitlist: 1, open: 2 };

/** What the request form may do. Public pages show the published status,
    while the artist can close intake in the studio before republishing, so
    the most restrictive of the two applies. Closed keeps only the artist's
    general contacts. */
export function intakeMode(published: CommissionStatus, draft: CommissionStatus): "request" | "waitlist" | null {
  const effective = openness[published] <= openness[draft] ? published : draft;
  return effective === "open" ? "request" : effective === "waitlist" ? "waitlist" : null;
}

const optionalMoney = z.number().nonnegative().max(1_000_000).nullable().default(null);
const reference = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  });

/** Fields a visitor submits. `website` is a honeypot that people leave empty. */
export const commissionRequestSchema = z
  .object({
    typeId: z.uuid(),
    name: z.string().trim().min(1).max(80),
    email: z.email().max(254).transform((s) => s.toLowerCase()),
    description: z.string().trim().min(10).max(4000),
    deadline: z.iso.date().nullable().default(null),
    budgetMin: optionalMoney,
    budgetMax: optionalMoney,
    references: z.array(reference).max(5).default([]),
    website: z.string().max(0).optional(),
  })
  .superRefine((r, ctx) => {
    if (r.budgetMin !== null && r.budgetMax !== null && r.budgetMin > r.budgetMax)
      ctx.addIssue({ code: "custom", message: "invalid_budget" });
  });
export type CommissionRequestInput = z.infer<typeof commissionRequestSchema>;

/** A deadline, when given, must not be in the past (UTC calendar date). */
export const validDeadline = (deadline: string | null, now: Date) =>
  deadline === null || deadline >= now.toISOString().slice(0, 10);

export type CommissionRequest = {
  id: string;
  typeId: string | null;
  typeName: string;
  intake: "request" | "waitlist";
  name: string;
  email: string;
  description: string;
  deadline: string | null;
  budgetMin: number | null;
  budgetMax: number | null;
  currency: string;
  references: string[];
  status: RequestStatus;
  createdAt: string;
  updatedAt: string;
};
