// Tests for loadConfig.
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadConfig } from './config';

describe('loadConfig', () => {
  it('gives push services an address they take', () => {
    const subject = (env: Record<string, string>) => loadConfig(env).pushSubject;
    const contact = { DAYMARK_CONTACT_EMAIL: 'hello@example.com' };
    const https = { DAYMARK_BASE_URL: 'https://daymark.example' };
    expect(subject({ ...https, ...contact })).toBe('https://daymark.example');
    expect(subject(contact)).toBe('mailto:hello@example.com');
    expect(subject({ ...contact, DAYMARK_PUSH_CONTACT: 'push@example.com' })).toBe(
      'mailto:push@example.com',
    );
  });

  it('has defaults that work on a laptop', () => {
    const config = loadConfig({});
    expect(config.baseUrl.origin).toBe('http://localhost:3000');
    expect(config.port).toBe(3000);
    expect(config.databasePath).toBe(resolve('data', 'daymark.db'));
  });

  it('reads the environment', () => {
    const config = loadConfig({
      DAYMARK_BASE_URL: 'https://daymark.example.com',
      DAYMARK_DATA_DIR: '/var/lib/daymark',
      PORT: '8080',
    });
    expect(config).toMatchObject({ port: 8080, databasePath: '/var/lib/daymark/daymark.db' });
    expect(config.baseUrl.origin).toBe('https://daymark.example.com');
  });

  it('sends no mail unless an SMTP server is named, and checks what it needs', () => {
    expect(loadConfig({}).smtp).toBeUndefined();
    expect(() => loadConfig({ DAYMARK_SMTP_HOST: 'mail.example.com' })).toThrow(
      /DAYMARK_SMTP_FROM/,
    );
    expect(() =>
      loadConfig({
        DAYMARK_SMTP_HOST: 'mail.example.com',
        DAYMARK_SMTP_FROM: 'daymark@example.com',
        DAYMARK_SMTP_USER: 'daymark',
      }),
    ).toThrow(/DAYMARK_SMTP_PASSWORD/);
    expect(
      loadConfig({ DAYMARK_SMTP_HOST: 'mail.example.com', DAYMARK_SMTP_FROM: 'a@example.com' })
        .smtp,
    ).toEqual({
      host: 'mail.example.com',
      port: 587,
      secure: false,
      user: undefined,
      password: undefined,
      from: 'a@example.com',
    });
    expect(
      loadConfig({
        DAYMARK_SMTP_HOST: 'mail.example.com',
        DAYMARK_SMTP_PORT: '465',
        DAYMARK_SMTP_FROM: 'a@example.com',
      }).smtp?.secure,
    ).toBe(true);
  });

  it('names no app for its links until both the package and its certificate are set', () => {
    const DAYMARK_PLAY_PACKAGE = 'com.example.daymark';
    const [one, two] = [Array(32).fill('AB').join(':'), Array(32).fill('0F').join(':')];
    expect(loadConfig({}).appLinks).toBeUndefined();
    // Selling the unlock names the package too; that alone hands over no links.
    expect(loadConfig({ DAYMARK_PLAY_PACKAGE }).appLinks).toBeUndefined();
    expect(() => loadConfig({ DAYMARK_PLAY_CERTIFICATE: one })).toThrow(/DAYMARK_PLAY_PACKAGE/);
    const read = (DAYMARK_PLAY_CERTIFICATE: string) =>
      loadConfig({ DAYMARK_PLAY_PACKAGE, DAYMARK_PLAY_CERTIFICATE }).appLinks;
    expect(read(`${one.toLowerCase()}, ${two}`)).toEqual({
      packageName: DAYMARK_PLAY_PACKAGE,
      certificates: [one, two],
    });
    // A SHA-1 fingerprint, a cut one, and one bad among good ones.
    for (const bad of [Array(20).fill('AB').join(':'), one.slice(0, -1), `${one},nope`, ',']) {
      expect(() => read(bad), bad).toThrow(/DAYMARK_PLAY_CERTIFICATE/);
    }
  });

  it('keeps images in the data folder unless told to use a bucket', () => {
    expect(loadConfig({ DAYMARK_DATA_DIR: '/srv/d' }).storage).toEqual({
      kind: 'folder',
      dir: '/srv/d/media',
    });
    expect(() => loadConfig({ DAYMARK_STORAGE: 's3' })).toThrow(/DAYMARK_S3_ENDPOINT/);
    expect(
      loadConfig({
        DAYMARK_STORAGE: 's3',
        DAYMARK_S3_ENDPOINT: 'http://storage:9000',
        DAYMARK_S3_BUCKET: 'daymark',
        DAYMARK_S3_ACCESS_KEY_ID: 'test-key',
        DAYMARK_S3_SECRET_ACCESS_KEY: 'test-secret',
      }).storage,
    ).toMatchObject({ kind: 's3', bucket: 'daymark', region: 'us-east-1', virtualHosted: false });
  });

  it('treats an empty value as unset, as Compose passes one', () => {
    const config = loadConfig({ DAYMARK_SECRET: '', DAYMARK_OWNER_EMAIL: '', PORT: '' });
    expect(config).toMatchObject({ secret: undefined, owner: undefined, port: 3000 });
  });

  it('stops with a reason on a bad value', () => {
    expect(() => loadConfig({ PORT: 'eighty' })).toThrow(/PORT/);
    expect(() => loadConfig({ DAYMARK_BASE_URL: 'ftp://x' })).toThrow(/DAYMARK_BASE_URL/);
    expect(() => loadConfig({ DAYMARK_BASE_URL: 'https://x.example.com/app' })).toThrow(/origin/);
  });

  it('reads the mode and the first owner, both or neither', () => {
    const config = loadConfig({
      DAYMARK_MODE: 'single-owner',
      DAYMARK_OWNER_EMAIL: 'ana@example.com',
      DAYMARK_OWNER_PASSWORD: 'a long enough password',
    });
    expect(config.mode).toBe('single-owner');
    expect(config.owner).toEqual({
      email: 'ana@example.com',
      password: 'a long enough password',
      name: 'Owner',
    });
    expect(loadConfig({}).owner).toBeUndefined();
    expect(() => loadConfig({ DAYMARK_OWNER_EMAIL: 'ana@example.com' })).toThrow(/both/);
    expect(() => loadConfig({ DAYMARK_MODE: 'solo' })).toThrow(/DAYMARK_MODE/);
    expect(() => loadConfig({ DAYMARK_SECRET: 'short' })).toThrow(/DAYMARK_SECRET/);
  });

  it('leaves out a provider named in DAYMARK_PROVIDERS_OFF, keys and all', () => {
    const keys = {
      DAYMARK_FACEBOOK_APP_ID: 'fb-id',
      DAYMARK_FACEBOOK_APP_SECRET: 'fb-secret',
      DAYMARK_GITHUB_CLIENT_ID: 'gh-id',
      DAYMARK_GITHUB_CLIENT_SECRET: 'gh-secret',
    };
    expect(Object.keys(loadConfig(keys).providers)).toEqual(['facebook', 'github']);
    expect(
      Object.keys(loadConfig({ ...keys, DAYMARK_PROVIDERS_OFF: 'Facebook' }).providers),
    ).toEqual(['github']);
    expect(loadConfig({ ...keys, DAYMARK_PROVIDERS_OFF: 'facebook, github' }).providers).toEqual(
      {},
    );
    const wrong = () => loadConfig({ DAYMARK_PROVIDERS_OFF: 'facebook, myspace' });
    expect(wrong).toThrow(/DAYMARK_PROVIDERS_OFF.*google, facebook, github/);
    // A Worker shows the message to anyone, so it never repeats what was typed.
    expect(wrong).not.toThrow(/myspace/);
  });

  it('turns on a sign-in provider only with both of its keys', () => {
    expect(loadConfig({}).providers).toEqual({});
    const config = loadConfig({
      DAYMARK_GITHUB_CLIENT_ID: 'gh-id',
      DAYMARK_GITHUB_CLIENT_SECRET: 'gh-secret',
      DAYMARK_GOOGLE_CLIENT_ID: '',
    });
    expect(config.providers).toEqual({ github: { clientId: 'gh-id', clientSecret: 'gh-secret' } });
    expect(() => loadConfig({ DAYMARK_FACEBOOK_APP_ID: 'fb' })).toThrow(
      /DAYMARK_FACEBOOK_APP_ID and DAYMARK_FACEBOOK_APP_SECRET/,
    );
  });

  it('makes no backups unless a bucket is named, and checks what it needs', () => {
    expect(loadConfig({}).backup).toBeUndefined();
    expect(() => loadConfig({ DAYMARK_BACKUP_BUCKET: 'backups' })).toThrow(
      /DAYMARK_BACKUP_ENDPOINT, DAYMARK_BACKUP_ACCESS_KEY_ID, DAYMARK_BACKUP_SECRET_ACCESS_KEY/,
    );
    expect(() =>
      loadConfig({ DAYMARK_BACKUP_BUCKET: 'backups', DAYMARK_BACKUP_PREFIX: 'a/b' }),
    ).toThrow(/DAYMARK_BACKUP_PREFIX/);
    expect(() =>
      loadConfig({ DAYMARK_BACKUP_BUCKET: 'backups', DAYMARK_BACKUP_PREFIX: 'uploads' }),
    ).toThrow(/images’ own folders/);
    expect(
      loadConfig({
        DAYMARK_BACKUP_BUCKET: 'backups',
        DAYMARK_BACKUP_ENDPOINT: 'https://s3.example.com',
        DAYMARK_BACKUP_ACCESS_KEY_ID: 'key',
        DAYMARK_BACKUP_SECRET_ACCESS_KEY: 'secret',
        DAYMARK_BACKUP_KEEP: '3',
      }).backup,
    ).toEqual({
      endpoint: 'https://s3.example.com',
      bucket: 'backups',
      region: 'us-east-1',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      virtualHosted: false,
      prefix: 'daymark-backups',
      keep: 3,
      hour: 3,
    });
  });
});
