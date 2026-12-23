// The words on Your account after opening the link sent to a new email address.

/**
 * The link for a new address (M46) ends at `/app/account?email=changed`, with an `error` when it
 * no longer applies. `null` when the page was opened any other way; `email` is the account's now.
 */
export function emailChangeWords(
  search: string,
  email: string,
): { done: string } | { error: string } | null {
  const params = new URLSearchParams(search);
  if (params.get('email') !== 'changed') return null;
  switch (params.get('error')) {
    case null:
      return { done: `Your email is changed. You sign in with ${email} from now on.` };
    case 'TOKEN_EXPIRED':
      return { error: 'That link has expired. Change your email again to get a new one.' };
    case 'EMAIL_TAKEN':
      return {
        error: `Another account has that address now, so you still sign in with ${email}.`,
      };
    case 'INVALID_USER':
      return { error: 'That link is for another account. Sign out here, then open it again.' };
    default:
      return {
        error: `That link was used before, or your email changed after it was sent. You sign in with ${email}.`,
      };
  }
}
