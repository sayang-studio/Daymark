// A tiny SMTP sink for tests that need mail (M35): it accepts every message on a local port and
// keeps it, so a test can open the link a confirmation or sign-in mail carries. No TLS, no auth.
import { createServer, type Server, type Socket } from 'node:net';

export type SentMail = { to: string; subject: string; text: string };

/** Undoes quoted-printable, which nodemailer uses for long lines such as links. */
function unquote(text: string): string {
  return text
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function parse(raw: string): SentMail {
  const split = raw.indexOf('\r\n\r\n');
  const head = raw.slice(0, split).replace(/\r\n[ \t]+/g, ' ');
  const header = (name: string) =>
    new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(head)?.[1]?.trim() ?? '';
  const body = raw.slice(split + 4);
  const encoding = header('Content-Transfer-Encoding');
  const text = /quoted-printable/i.test(encoding)
    ? Buffer.from(unquote(body), 'latin1').toString('utf8')
    : /base64/i.test(encoding)
      ? Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8')
      : body;
  return { to: header('To'), subject: header('Subject'), text };
}

export type MailSink = {
  port: number;
  mails: SentMail[];
  /** Waits for a mail to an address whose text matches, and gives its first link. */
  linkTo: (to: string, match?: RegExp) => Promise<string>;
  stop: () => Promise<void>;
};

export async function startMailSink(): Promise<MailSink> {
  const mails: SentMail[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let buffer = '';
    let data: string | null = null;
    const say = (line: string) => socket.write(`${line}\r\n`);
    say('220 sink ready');
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('latin1');
      for (;;) {
        if (data !== null) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          data += buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          mails.push(parse(data.replace(/^\.\./gm, '.')));
          data = null;
          say('250 kept');
          continue;
        }
        const at = buffer.indexOf('\r\n');
        if (at === -1) return;
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') say('250 sink');
        else if (verb === 'DATA') {
          data = '';
          say('354 go on');
        } else if (verb === 'QUIT') {
          say('221 bye');
          socket.end();
        } else say('250 ok');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || !address) throw new Error('The mail sink has no port');

  const linkTo = async (to: string, match = /./) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const mail = mails.find((m) => m.to.includes(to) && match.test(m.text));
      const link = mail && /https?:\/\/\S+/.exec(mail.text)?.[0];
      if (mail && link) {
        mails.splice(mails.indexOf(mail), 1);
        return link;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`No mail to ${to} came: ${JSON.stringify(mails.map((m) => m.subject))}`);
  };

  return {
    port: address.port,
    mails,
    linkTo,
    stop: async () => {
      sockets.forEach((s) => s.destroy());
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
