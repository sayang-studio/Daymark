// What reaches the log of an unexpected error (M42): its kind, message and where it came from,
// never the values a failed query carried (hashes, sealed secrets, addresses) nor what a cause
// holds. The answer to the visitor says only that something went wrong.

/** An error as one log-safe line and its stack frames. */
export function safeError(error: unknown): string {
  if (!(error instanceof Error)) return 'A non-error was thrown';
  // Drizzle puts a failed query's parameters after `params:`; keep the statement, drop them.
  const message = error.message.split(/\n?params:/)[0] ?? '';
  const frames = (error.stack ?? '')
    .split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .slice(0, 8);
  return [`${error.name}: ${message}`, ...frames].join('\n');
}

/** Logs an unexpected error with what was being done. */
export function logError(doing: string, error: unknown): void {
  console.error(`${doing}: ${safeError(error)}`);
}
