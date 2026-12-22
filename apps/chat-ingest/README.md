# chat-ingest

A read-only bot that sits in the J floor group chat. It collects the messages
and, once a night, turns them into suggestions (events, congratulations,
opinions) that the board reviews in the app.

**Read-only.** The bot never sends a message, a read receipt or a presence
update. The protocol's own delivery acknowledgements are sent automatically by
the chat library; the bot does not control them. Only `src/whatsapp/` talks to
the chat provider.

```
listener (always on)           nightly extractor (systemd timer)
  WhatsApp -> store              chat -> sites, models -> app
        \                            ^
         `-- src/whatsapp/ ----------'
   src/parts.ts: what the bot is made of (chat, models, event sites, app)
```

## The two files that say what the bot is

- **`src/parts.ts`**: one line per part. The chat is WhatsApp, the models are the
  local ones, the event sites are Luma, the app is J-OS.
- **`src/extract/night.ts`**: what a night does, top to bottom: read the unread
  messages, find events, congrats and opinions, post them, keep and purge.

The entry points are `src/listener/main.ts` (the listener) and
`src/extract/main.ts` (the nightly job). The units and the release script name them.

## To add an event site

Write one file in `src/sites/` that says the site's facts: its name, the hosts of
its event pages and of its pictures, and how a page names an event (the same
address for every link to one event). Add it to `eventSites` in `src/parts.ts`.
Reading, the place rule, the payload and the picture checks are shared.

## To change the chat

Only `src/whatsapp/` knows WhatsApp. Make the new chat return the `Chat` type
from `src/chat.ts` in `chatOn` or a sibling, and change its line in `src/parts.ts`.

## To change the models

The `Models` type in `src/models.ts` has four functions: `decide`, `extract`,
`findSpans` and `readDates`. `localModels(config)` builds them from Ollama and the
Python sidecar in `sidecar/`. Change that function, or its line in `src/parts.ts`.

## Secrets and retention

- The link code printed in the terminal is a secret until it has been scanned.
  Anyone who scans it controls the bot's session. Do not paste it anywhere
  except into a QR generator on your own machine.
- The raw chat stays on the bot's server only and is deleted after 30 days.
- Pictures are kept beside the database in `pictures/`, mode 600, and deleted
  with their message. Nothing from the chat or the pages is logged, only counts.
- Configuration comes from `CHAT_*` environment variables (see `src/config.ts`
  and `deploy/env.example`).

The Luma pages are read from the internet, so their content is untrusted and is
checked field by field. The bot opens at most 20 pages a night per site, follows
at most three redirects, and reads at most 2 MB of each page.

## Setup and operation

See the deployment runbook (for maintainers), section "Chat bot".

## Development

`bun run test`, `bun run typecheck` and `bun run lint` check the package.
`bun run build` makes the release the server runs and starts both programs from
it once; CI does the same on every pull request.
