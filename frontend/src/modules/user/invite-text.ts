// review status:unreviewed

import { zInviteMembersBody } from 'sdk/zod.gen';

/** True for exactly the addresses an invite submit accepts: everything added to the list passes the form. */
export const isInviteEmail = (value: string) => zInviteMembersBody.shape.emails.element.safeParse(value).success;

// Bounded on both sides: a character no address may hold fails the whole match (jöhn@x.com never reads as hn@x.com).
const addressPattern = /(?<![^\s<(:"[])[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}(?![A-Z0-9_-])/gi;

/** Splits text into lowercased, unique addresses; a part with no address goes to `unparsed` for the form to name. */
export const parseInviteText = (text: string) => {
  const emails = new Set<string>();
  const unparsed = new Set<string>();

  // Quoted display names are removed first: the comma in "Doe, Jane" <jane@x.com> separates nothing.
  for (const part of text.replace(/"[^"\n]*"(?=\s*<)/g, ' ').split(/[\n\r,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    const found = (isInviteEmail(trimmed) ? [trimmed] : (trimmed.match(addressPattern) ?? []))
      .map((email) => email.toLowerCase())
      .filter(isInviteEmail);
    for (const email of found) emails.add(email);
    if (!found.length) unparsed.add(trimmed);
  }

  return { emails: [...emails], unparsed: [...unparsed] };
};
