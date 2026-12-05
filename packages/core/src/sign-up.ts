// Who may make an account on their own (M35): the email domain list, shared by the server's
// checks and the settings screen.

/** The part of an address after its last `@`, in lower case. */
export function emailDomain(email: string): string {
  return email
    .slice(email.lastIndexOf('@') + 1)
    .trim()
    .toLowerCase();
}

/**
 * Whether self sign-up may make an account for this address: any domain when the list is empty,
 * otherwise only the listed domains themselves (not their subdomains, which an admin lists).
 */
export function domainAllowed(email: string, domains: readonly string[]): boolean {
  if (domains.length === 0) return true;
  const domain = emailDomain(email);
  return domains.some((allowed) => allowed === domain);
}

/** A list typed by an admin, one domain per line or separated by commas, with any `@` dropped. */
export function parseDomainList(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\s,;]+/)) {
    const domain = part.trim().toLowerCase().replace(/^@/, '');
    if (domain) seen.add(domain);
  }
  return [...seen];
}
