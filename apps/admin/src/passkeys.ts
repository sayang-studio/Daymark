// Passkeys in the browser (M31): the WebAuthn ceremonies, loaded only when someone uses one.
import { api } from './api';

/** Whether this browser can make and use passkeys at all. */
export const passkeysWork = () =>
  typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function';

/** Someone closed the browser's passkey sheet or let it time out: nothing to report. */
export const cancelled = (error: unknown) =>
  error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError');

/** A name for a new passkey from the browser and system, such as “Firefox on macOS”. */
export function deviceName(agent = navigator.userAgent): string {
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /Firefox\//.test(agent)
      ? 'Firefox'
      : /Chrome\//.test(agent)
        ? 'Chrome'
        : /Safari\//.test(agent)
          ? 'Safari'
          : 'A browser';
  const system = /iPhone|iPad/.test(agent)
    ? 'iOS'
    : /Android/.test(agent)
      ? 'Android'
      : /Mac OS X/.test(agent)
        ? 'macOS'
        : /Windows/.test(agent)
          ? 'Windows'
          : /Linux/.test(agent)
            ? 'Linux'
            : null;
  return system ? `${browser} on ${system}` : browser;
}

/** Makes a passkey for the signed-in account and saves it under a name. */
export async function addPasskey(name = deviceName()): Promise<void> {
  const { startRegistration } = await import('@simplewebauthn/browser');
  const optionsJSON = (await api.passkeyOptions()) as unknown as Parameters<
    typeof startRegistration
  >[0]['optionsJSON'];
  const response = await startRegistration({ optionsJSON });
  await api.addPasskey(response, name);
}

/** Signs in with any passkey this browser or a phone holds for this Daymark. */
export async function signInWithPasskey(): Promise<void> {
  const { startAuthentication } = await import('@simplewebauthn/browser');
  const optionsJSON = (await api.passkeyChallenge()) as unknown as Parameters<
    typeof startAuthentication
  >[0]['optionsJSON'];
  const response = await startAuthentication({ optionsJSON });
  await api.signInPasskey(response);
}
