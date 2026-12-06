# Security

## Reporting a vulnerability

Please report a vulnerability privately, through GitHub's **Report a vulnerability** button on
this repository's **Security** tab (a private security advisory). Don't open a public issue or
pull request for it. Say what you found, how to reproduce it and which version or commit you
tested. You'll get an answer within a week; once a fix is released, the advisory is published and
you're credited unless you'd rather not be.

## Scope

In scope: the code in this repository, which means the server (`apps/server`), the management app
(`apps/admin`), the deck renderer (`packages/presentation`), the packages they use, the Docker
image built from `docker/Dockerfile`, and the Cloudflare Workers target. That includes:

- reaching a deck, moment, image or account you aren't a member of, or seeing a covered moment
  before its reveal;
- getting around sign-in, a second step, a deck's password or a rate limit;
- reading a stored secret (a webhook's, a push subscription's, a token) from outside the server;
- making the server fetch an address on its own network;
- script injection in any page, and anything that lets another site act for a signed-in person.

Out of scope: a self-hosted instance's own setup (its proxy, TLS, operating system, backups and
how `DAYMARK_SECRET` is kept), denial of service by sheer volume, findings that need an admin
account or physical access to the server, and the static page in `legacy/`, which nothing serves.

## Supported versions

Only the latest release gets fixes. The live instance tracks `main`.

## How Daymark protects what it keeps

The rules, and the limits stated plainly (including post-quantum readiness), are in
[`docs/architecture.md`, Security](docs/architecture.md#security).
