# chat-ingest

A read-only bot that sits in the J floor group chat. It collects the messages
and, once a night, turns them into suggestions (events, congratulations,
opinions) that the board reviews in the app.

**Read-only.** The bot never sends a message, a read receipt or a presence
update. The protocol's own delivery acknowledgements are sent automatically by
the chat library; the bot does not control them. Only `src/listener/` talks to
the chat provider, and it hands the rest of the code an event stream and
nothing else.

## Two services

- **Listener** (`bun run listen`): stays connected and stores incoming group
  messages in a local SQLite database on the bot's server. Its WhatsApp session
  lives in a second SQLite file (`CHAT_AUTH_DB_PATH`). Started in a terminal
  while not linked, it prints a link code; as a service it exits with status 3
  instead.
- **Nightly extractor** (`bun run extract`): runs from a systemd timer. It
  classifies the new messages with small local models, resolves dates with a
  Python sidecar, and posts the suggestions to the backend. For an opinion it
  also marks each reply that looks off the first message's topic with
  `isDoubted`; the board's review starts with those replies removed. A
  discussion that keeps fewer than two replies from others is dropped. The model never sees a name.

The units, the model setup and an example environment file are in `deploy/`.

## Secrets and retention

- The link code printed in the terminal is a secret until it has been scanned.
  Anyone who scans it controls the bot's session. Do not paste it anywhere
  except into a QR generator on your own machine.
- The raw chat stays on the bot's server only and is deleted after 30 days.
- Configuration comes from `CHAT_*` environment variables (see `src/config.ts`
  and `deploy/env.example`).

## Setup and operation

See the deployment runbook (for maintainers), section "Chat bot".

## Development

`bun run test`, `bun run typecheck` and `bun run lint` check the package.
`bun run build` makes the release the server runs and starts both programs from
it once; CI does the same on every pull request.
