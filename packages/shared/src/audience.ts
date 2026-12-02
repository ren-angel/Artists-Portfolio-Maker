import { z } from "zod";

/* Audience lists: readers who follow a comic series and Mail Club members.
   Each membership is a separate preference, so leaving the Mail Club never
   changes a series follow and vice versa. */

export const audienceLists = ["series", "club"] as const;
export type AudienceList = (typeof audienceLists)[number];
export const membershipStatuses = ["pending", "confirmed", "unsubscribed"] as const;
export type MembershipStatus = (typeof membershipStatuses)[number];

export const signupSchema = z.object({
  email: z.email().max(254).transform((s) => s.toLowerCase()),
  /** Series page ID for follows; absent for the Mail Club. */
  series: z.uuid().optional(),
  website: z.string().max(0).optional(),
});

/** Membership tokens are 32 random bytes in base64url, carried in a URL fragment. */
export const membershipToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Transitions for a signup request on an existing membership. Returns what
    to store and whether a confirmation email should be (re)sent. A confirmed
    member signing up again changes nothing and receives nothing, so the form
    never reveals who is subscribed. */
export function signupTransition(current: MembershipStatus | null, minutesSinceLastMail: number | null) {
  if (current === "confirmed") return { status: "confirmed" as const, mail: false };
  const recentlyMailed = minutesSinceLastMail !== null && minutesSinceLastMail < 10;
  return { status: "pending" as const, mail: !recentlyMailed };
}

export const broadcastSchema = z.object({
  /** Client-generated ID: retrying the same send never duplicates it. */
  id: z.uuid(),
  subject: z.string().trim().min(1).max(150),
  body: z.string().trim().min(1).max(20000),
});
export type Broadcast = z.infer<typeof broadcastSchema>;

/** Plain-text newsletter body with the mandatory unsubscribe footer. */
export function newsletterText(body: string, artist: string, unsubscribe: string, en: boolean) {
  return (
    body.trim() +
    "\n\n—\n" +
    (en
      ? `You receive this because you joined ${artist}'s Mail Club. Leave the Mail Club (other preferences are kept): ${unsubscribe}`
      : `Você recebe esta mensagem porque entrou no Mail Club de ${artist}. Sair do Mail Club (as outras preferências continuam): ${unsubscribe}`)
  );
}
