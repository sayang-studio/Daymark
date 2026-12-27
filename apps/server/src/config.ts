// Reads and checks Daymark's configuration from the environment.
import { join, resolve } from 'node:path';

import { z } from 'zod';

import { parseCertificates, type AppLinks } from './app-links';
import { parseServiceAccount, type PlayConfig } from './play';

import { olderSecrets } from './secrets';

const EnvSchema = z.object({
  /** The public origin visitors and links use, e.g. https://daymark.example.com. */
  DAYMARK_BASE_URL: z
    .url({ protocol: /^https?$/, error: 'DAYMARK_BASE_URL must be an http(s) URL' })
    .default('http://localhost:3000'),
  /** Where the database and the generated secret live. */
  DAYMARK_DATA_DIR: z.string().min(1).default('./data'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  /** `single-owner`: one account, no sign-up. `multi-user`: admins decide on registration. */
  DAYMARK_MODE: z.enum(['multi-user', 'single-owner']).default('multi-user'),
  /**
   * Signs sessions and, through keys derived from it, seals stored secrets (M42). Without it,
   * Daymark makes one and keeps it in the data folder.
   */
  DAYMARK_SECRET: z
    .string()
    .min(32, { error: 'DAYMARK_SECRET must be at least 32 characters' })
    .optional(),
  /**
   * Secrets used before DAYMARK_SECRET, comma-separated, newest first: what they sealed still
   * opens, and is sealed again with the current one at the next start (M42).
   */
  DAYMARK_OLD_SECRETS: z.string().optional(),
  /** Set when Daymark runs behind a reverse proxy that sets `X-Forwarded-For`. */
  DAYMARK_TRUST_PROXY: z.stringbool().default(false),
  /** The first owner, created on start when there is no account yet. */
  DAYMARK_OWNER_EMAIL: z
    .email({ error: 'DAYMARK_OWNER_EMAIL must be an email address' })
    .optional(),
  DAYMARK_OWNER_PASSWORD: z
    .string()
    .min(10, { error: 'DAYMARK_OWNER_PASSWORD must be at least 10 characters' })
    .optional(),
  DAYMARK_OWNER_NAME: z.string().min(1).default('Owner'),
  /** Where images live: `folder` (in the data folder, the default) or an `s3`-compatible bucket. */
  DAYMARK_STORAGE: z.enum(['folder', 's3']).default('folder'),
  DAYMARK_S3_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  DAYMARK_S3_BUCKET: z.string().min(1).optional(),
  DAYMARK_S3_REGION: z.string().min(1).default('us-east-1'),
  DAYMARK_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  DAYMARK_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** `bucket.host` addresses instead of `host/bucket`; path-style S3 services (RustFS, MinIO) want it off. */
  DAYMARK_S3_VIRTUAL_HOSTED: z.stringbool().default(false),
  /** Optional mail (M21): without a host, Daymark sends nothing and links are copied by hand. */
  DAYMARK_SMTP_HOST: z.string().min(1).optional(),
  DAYMARK_SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  /** TLS from the first byte (port 465); otherwise STARTTLS when the server offers it. */
  DAYMARK_SMTP_SECURE: z.stringbool().optional(),
  DAYMARK_SMTP_USER: z.string().min(1).optional(),
  DAYMARK_SMTP_PASSWORD: z.string().min(1).optional(),
  /** The sender, such as `Daymark <daymark@example.com>`. */
  DAYMARK_SMTP_FROM: z.string().min(3).optional(),
  /**
   * The sender for Cloudflare Email Sending on Workers (M38), an address on a domain onboarded
   * there, such as `Daymark <daymark@example.com>`; `DAYMARK_SMTP_FROM` when unset.
   */
  DAYMARK_MAIL_FROM: z.string().min(3).optional(),
  /**
   * Optional nightly backups (M22) to an S3-compatible bucket, Node only. Without a bucket,
   * Daymark makes none.
   */
  DAYMARK_BACKUP_BUCKET: z.string().min(1).optional(),
  DAYMARK_BACKUP_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  DAYMARK_BACKUP_REGION: z.string().min(1).default('us-east-1'),
  DAYMARK_BACKUP_ACCESS_KEY_ID: z.string().min(1).optional(),
  DAYMARK_BACKUP_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  DAYMARK_BACKUP_VIRTUAL_HOSTED: z.stringbool().default(false),
  /** The folder in the bucket the backups go into, one folder each. */
  DAYMARK_BACKUP_PREFIX: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/, {
      error: 'DAYMARK_BACKUP_PREFIX must be one folder name of letters, digits, _ . or -',
    })
    .refine((prefix) => prefix !== 'uploads' && prefix !== 'library', {
      error: 'DAYMARK_BACKUP_PREFIX can’t be uploads or library, the images’ own folders',
    })
    .default('daymark-backups'),
  /** How many backups to keep; older ones are deleted after a new one is made. */
  DAYMARK_BACKUP_KEEP: z.coerce.number().int().min(1).max(365).default(7),
  /** The hour of the day, in UTC, to make the backup at. */
  DAYMARK_BACKUP_HOUR: z.coerce.number().int().min(0).max(23).default(3),
  /**
   * Selling the unlock in the Android app (M52): the app's package, the one-time product's id and
   * a Google Cloud service account's JSON key with access to Play Console. Without all three, no
   * purchase can be checked and Google is never called.
   */
  DAYMARK_PLAY_PACKAGE: z
    .string()
    .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/)
    .optional(),
  DAYMARK_PLAY_PRODUCT: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._]{0,138}$/)
    .default('unlock'),
  DAYMARK_PLAY_SERVICE_ACCOUNT: z.string().min(2).max(10_000).optional(),
  /**
   * Lets the app named by DAYMARK_PLAY_PACKAGE open this address's links (M49): the SHA-256
   * fingerprint of the certificate it is signed with. Without it, no app may.
   */
  DAYMARK_PLAY_CERTIFICATE: z.string().max(1000).optional(),
  /** Optional photo search in the editor (M29): an Unsplash access key and a Pexels API key. */
  DAYMARK_UNSPLASH_KEY: z.string().min(1).max(200).optional(),
  DAYMARK_PEXELS_KEY: z.string().min(1).max(200).optional(),
  /**
   * Optional sign-in with Google, Facebook and GitHub (M35): each provider is on only when both
   * of its keys are set, here or as Workers secrets; there is no settings screen for them.
   */
  DAYMARK_GOOGLE_CLIENT_ID: z.string().min(1).max(300).optional(),
  DAYMARK_GOOGLE_CLIENT_SECRET: z.string().min(1).max(300).optional(),
  DAYMARK_FACEBOOK_APP_ID: z.string().min(1).max(300).optional(),
  DAYMARK_FACEBOOK_APP_SECRET: z.string().min(1).max(300).optional(),
  DAYMARK_GITHUB_CLIENT_ID: z.string().min(1).max(300).optional(),
  DAYMARK_GITHUB_CLIENT_SECRET: z.string().min(1).max(300).optional(),
  /** Providers to leave out though their keys are set, such as `facebook` or `facebook,github`. */
  DAYMARK_PROVIDERS_OFF: z.string().max(100).optional(),
  /** The release this build is, such as `v1.2.0`; the Docker image sets it. */
  DAYMARK_RELEASE: z.string().max(40).optional(),
  /** Where people write about their data; the privacy policy shows it. */
  DAYMARK_CONTACT_EMAIL: z
    .email({ error: 'DAYMARK_CONTACT_EMAIL must be an email address' })
    .optional(),
  /** Whom browsers' push services may write to about this Daymark (M24); its address otherwise. */
  DAYMARK_PUSH_CONTACT: z
    .email({ error: 'DAYMARK_PUSH_CONTACT must be an email address' })
    .optional(),
  /**
   * The `ffmpeg` that prepares video backgrounds (M27): a name on the PATH or a full path, with
   * `ffprobe` beside it; `off` turns video uploads off. Without one found, they are off too.
   */
  DAYMARK_FFMPEG: z
    .string()
    .regex(/^[^\0\n]{1,300}$/, { error: 'DAYMARK_FFMPEG must be a program name, a path or off' })
    .default('ffmpeg'),
});

export type Mode = 'multi-user' | 'single-owner';

export type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string | undefined;
  password: string | undefined;
  from: string;
};

/** The sign-in providers (M35), in the order the sign-in screen shows them. */
export const PROVIDERS = ['google', 'facebook', 'github'] as const;
export type Provider = (typeof PROVIDERS)[number];
export type ProviderKeys = Partial<Record<Provider, { clientId: string; clientSecret: string }>>;

export type BackupConfig = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  virtualHosted: boolean;
  prefix: string;
  keep: number;
  hour: number;
};

export type Config = {
  baseUrl: URL;
  dataDir: string;
  databasePath: string;
  mode: Mode;
  secret: string | undefined;
  /** Older secrets, newest first: see DAYMARK_OLD_SECRETS. */
  oldSecrets: string[];
  trustProxy: boolean;
  owner: { email: string; password: string; name: string } | undefined;
  port: number;
  host: string;
  /** Mail through an SMTP server, or `undefined` when none is configured. */
  smtp: SmtpConfig | undefined;
  /** The sender the Worker's Email Sending binding uses (M38), or `undefined`. */
  mailFrom: string | undefined;
  /** Checking Google Play purchases of the unlock (M52), or `undefined`. */
  play: PlayConfig | undefined;
  /** The Android app that may open this address's links (M49), or `undefined` for none. */
  appLinks: AppLinks | undefined;
  /** Nightly backups, or `undefined` when no backup bucket is configured. */
  backup: BackupConfig | undefined;
  /** The running release, `undefined` for a build from source. */
  release: string | undefined;
  /** Where people write about their data (`/privacy`), or `undefined`. */
  contactEmail: string | undefined;
  /** Keys for sign-in providers; a provider without both is off. */
  providers: ProviderKeys;
  /** Keys for photo search; a provider without one is off. */
  photos: { unsplash: string | undefined; pexels: string | undefined };
  /** The VAPID `sub` push services see: `mailto:` the contact, or the public address. */
  pushSubject: string;
  /** The `ffmpeg` to look for at start-up, or `null` when video uploads are switched off. */
  ffmpeg: string | null;
  storage:
    | { kind: 'folder'; dir: string }
    | {
        kind: 's3';
        endpoint: string;
        bucket: string;
        region: string;
        accessKeyId: string;
        secretAccessKey: string;
        virtualHosted: boolean;
      };
};

/** Reads and checks the environment once, at start-up; a mistake stops the server with a reason. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  // An empty value counts as unset, as Compose passes `${NAME:-}` for a name nobody set.
  const set = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const parsed = EnvSchema.safeParse(set);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Daymark can't start, the configuration has problems:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  const baseUrl = new URL(e.DAYMARK_BASE_URL);
  if (baseUrl.pathname !== '/' || baseUrl.search || baseUrl.hash) {
    throw new Error('Daymark can’t start: DAYMARK_BASE_URL must be an origin without a path.');
  }
  if (!e.DAYMARK_OWNER_EMAIL !== !e.DAYMARK_OWNER_PASSWORD) {
    throw new Error(
      'Daymark can’t start: set both DAYMARK_OWNER_EMAIL and DAYMARK_OWNER_PASSWORD, or neither.',
    );
  }
  const dataDir = resolve(e.DAYMARK_DATA_DIR);
  let storage: Config['storage'] = { kind: 'folder', dir: join(dataDir, 'media') };
  if (e.DAYMARK_STORAGE === 's3') {
    const missing = (
      [
        'DAYMARK_S3_ENDPOINT',
        'DAYMARK_S3_BUCKET',
        'DAYMARK_S3_ACCESS_KEY_ID',
        'DAYMARK_S3_SECRET_ACCESS_KEY',
      ] as const
    ).filter((name) => !e[name]);
    if (missing.length > 0) {
      throw new Error(`Daymark can’t start: DAYMARK_STORAGE=s3 also needs ${missing.join(', ')}.`);
    }
    storage = {
      kind: 's3',
      endpoint: e.DAYMARK_S3_ENDPOINT ?? '',
      bucket: e.DAYMARK_S3_BUCKET ?? '',
      region: e.DAYMARK_S3_REGION,
      accessKeyId: e.DAYMARK_S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: e.DAYMARK_S3_SECRET_ACCESS_KEY ?? '',
      virtualHosted: e.DAYMARK_S3_VIRTUAL_HOSTED,
    };
  }
  let smtp: SmtpConfig | undefined;
  if (e.DAYMARK_SMTP_HOST) {
    if (!e.DAYMARK_SMTP_FROM) {
      throw new Error('Daymark can’t start: DAYMARK_SMTP_HOST also needs DAYMARK_SMTP_FROM.');
    }
    if (!e.DAYMARK_SMTP_USER !== !e.DAYMARK_SMTP_PASSWORD) {
      throw new Error(
        'Daymark can’t start: set both DAYMARK_SMTP_USER and DAYMARK_SMTP_PASSWORD, or neither.',
      );
    }
    smtp = {
      host: e.DAYMARK_SMTP_HOST,
      port: e.DAYMARK_SMTP_PORT,
      secure: e.DAYMARK_SMTP_SECURE ?? e.DAYMARK_SMTP_PORT === 465,
      user: e.DAYMARK_SMTP_USER,
      password: e.DAYMARK_SMTP_PASSWORD,
      from: e.DAYMARK_SMTP_FROM,
    };
  }
  let backup: BackupConfig | undefined;
  if (e.DAYMARK_BACKUP_BUCKET) {
    const missing = (
      [
        'DAYMARK_BACKUP_ENDPOINT',
        'DAYMARK_BACKUP_ACCESS_KEY_ID',
        'DAYMARK_BACKUP_SECRET_ACCESS_KEY',
      ] as const
    ).filter((name) => !e[name]);
    if (missing.length > 0) {
      throw new Error(
        `Daymark can’t start: DAYMARK_BACKUP_BUCKET also needs ${missing.join(', ')}.`,
      );
    }
    backup = {
      endpoint: e.DAYMARK_BACKUP_ENDPOINT ?? '',
      bucket: e.DAYMARK_BACKUP_BUCKET,
      region: e.DAYMARK_BACKUP_REGION,
      accessKeyId: e.DAYMARK_BACKUP_ACCESS_KEY_ID ?? '',
      secretAccessKey: e.DAYMARK_BACKUP_SECRET_ACCESS_KEY ?? '',
      virtualHosted: e.DAYMARK_BACKUP_VIRTUAL_HOSTED,
      prefix: e.DAYMARK_BACKUP_PREFIX,
      keep: e.DAYMARK_BACKUP_KEEP,
      hour: e.DAYMARK_BACKUP_HOUR,
    };
  }
  let play: PlayConfig | undefined;
  if (e.DAYMARK_PLAY_PACKAGE && e.DAYMARK_PLAY_SERVICE_ACCOUNT) {
    play = {
      packageName: e.DAYMARK_PLAY_PACKAGE,
      product: e.DAYMARK_PLAY_PRODUCT,
      ...parseServiceAccount(e.DAYMARK_PLAY_SERVICE_ACCOUNT),
    };
  }
  let appLinks: AppLinks | undefined;
  if (e.DAYMARK_PLAY_CERTIFICATE) {
    if (!e.DAYMARK_PLAY_PACKAGE) {
      throw new Error(
        'Daymark can’t start: DAYMARK_PLAY_CERTIFICATE also needs DAYMARK_PLAY_PACKAGE.',
      );
    }
    appLinks = {
      packageName: e.DAYMARK_PLAY_PACKAGE,
      certificates: parseCertificates(e.DAYMARK_PLAY_CERTIFICATE),
    };
  }
  const providers: ProviderKeys = {};
  const pairs = {
    google: ['DAYMARK_GOOGLE_CLIENT_ID', 'DAYMARK_GOOGLE_CLIENT_SECRET'],
    facebook: ['DAYMARK_FACEBOOK_APP_ID', 'DAYMARK_FACEBOOK_APP_SECRET'],
    github: ['DAYMARK_GITHUB_CLIENT_ID', 'DAYMARK_GITHUB_CLIENT_SECRET'],
  } as const;
  const off = (e.DAYMARK_PROVIDERS_OFF ?? '')
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  const unknown = off.some((name) => !(PROVIDERS as readonly string[]).includes(name));
  if (unknown) {
    throw new Error(
      `Daymark can’t start: DAYMARK_PROVIDERS_OFF names a provider it doesn’t know; use ${PROVIDERS.join(', ')}.`,
    );
  }
  for (const provider of PROVIDERS) {
    const [idName, secretName] = pairs[provider];
    const [clientId, clientSecret] = [e[idName], e[secretName]];
    if (!clientId !== !clientSecret) {
      throw new Error(`Daymark can’t start: set both ${idName} and ${secretName}, or neither.`);
    }
    if (clientId && clientSecret && !off.includes(provider))
      providers[provider] = { clientId, clientSecret };
  }
  // Some push services refuse an http address (a local test), so the contact people see steps in.
  const pushContact =
    e.DAYMARK_PUSH_CONTACT ?? (baseUrl.protocol === 'https:' ? undefined : e.DAYMARK_CONTACT_EMAIL);
  return {
    baseUrl,
    dataDir,
    smtp,
    providers,
    mailFrom: e.DAYMARK_MAIL_FROM ?? e.DAYMARK_SMTP_FROM,
    backup,
    play,
    appLinks,
    release: e.DAYMARK_RELEASE,
    contactEmail: e.DAYMARK_CONTACT_EMAIL,
    photos: { unsplash: e.DAYMARK_UNSPLASH_KEY, pexels: e.DAYMARK_PEXELS_KEY },
    pushSubject: pushContact ? `mailto:${pushContact}` : baseUrl.origin,
    ffmpeg: e.DAYMARK_FFMPEG.toLowerCase() === 'off' ? null : e.DAYMARK_FFMPEG,
    databasePath: join(dataDir, 'daymark.db'),
    mode: e.DAYMARK_MODE,
    secret: e.DAYMARK_SECRET,
    oldSecrets: olderSecrets(e.DAYMARK_OLD_SECRETS),
    trustProxy: e.DAYMARK_TRUST_PROXY,
    owner:
      e.DAYMARK_OWNER_EMAIL && e.DAYMARK_OWNER_PASSWORD
        ? {
            email: e.DAYMARK_OWNER_EMAIL,
            password: e.DAYMARK_OWNER_PASSWORD,
            name: e.DAYMARK_OWNER_NAME,
          }
        : undefined,
    port: e.PORT,
    host: e.HOST,
    storage,
  };
}
