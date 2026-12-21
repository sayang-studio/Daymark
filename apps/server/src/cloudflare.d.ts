// The few Cloudflare Workers types the Worker entry uses, declared here so the server keeps one
// tsconfig with Node's types (the full Workers types clash with them).

declare module 'cloudflare:workers' {
  export abstract class DurableObject<Env = unknown> {
    protected ctx: DurableObjectState;
    protected env: Env;
    constructor(ctx: DurableObjectState, env: Env);
    fetch?(request: Request): Response | Promise<Response>;
    alarm?(): void | Promise<void>;
  }
}

interface DurableObjectState {
  readonly storage: import('@daymark/db/durable').DurableStorage & {
    get<T>(key: string): Promise<T | undefined>;
    put<T>(key: string, value: T): Promise<void>;
    setAlarm(scheduledTime: number): Promise<void>;
    deleteAlarm(): Promise<void>;
    /** Point-in-time recovery (M54): a bookmark for a moment in the last 30 days. */
    getBookmarkForTime(timestamp: number | Date): Promise<string>;
    /** Brings the whole storage back to the bookmark the next time the object starts. */
    onNextSessionRestoreBookmark(bookmark: string): Promise<string>;
  };
  /** Ends the object at once; the next request starts it anew. */
  abort(reason?: string): void;
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}

interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

interface Fetcher {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
}
