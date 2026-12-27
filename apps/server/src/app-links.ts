// Which Android app may open this Daymark's links (M49): `/.well-known/assetlinks.json`, which
// Android fetches before it lets an app that names this address take its links from the browser.
export type AppLinks = {
  /** The app's package name, such as `com.example.daymark`. */
  packageName: string;
  /** SHA-256 fingerprints of the certificates the app is signed with, as `AB:CD:…`. */
  certificates: string[];
};

const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/** Reads `DAYMARK_PLAY_CERTIFICATE`: one fingerprint, or several with commas between. */
export function parseCertificates(text: string): string[] {
  const found = text
    .toUpperCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  if (found.length === 0 || !found.every((one) => FINGERPRINT.test(one))) {
    throw new Error(
      'DAYMARK_PLAY_CERTIFICATE must be the SHA-256 fingerprint of the app’s signing certificate, 32 pairs such as AB:CD:…, with commas between several.',
    );
  }
  return found;
}

/** The Digital Asset Links statement: this app may open this address's links, and nothing more. */
export const assetLinks = ({ packageName, certificates }: AppLinks) => [
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: packageName,
      sha256_cert_fingerprints: certificates,
    },
  },
];
