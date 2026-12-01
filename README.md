# Cloudroom limits

A plugin for the [Cloudroom](https://cloudroom.dev) app. It adds a source called **~/cloudroom limits** to the usage popover. There you see how much of the shared Claude, Codex and Cursor limits **you** have used, as the owner of the server gave them to you.

- One bar per window (`5h`, `7d`, `plan`). 100% means your whole share is used.
- When the **owner's own account** is used up, you see a full red row `5h owner` (or `7d owner`) that counts down to when the owner's account comes back.
- A provider the owner did not share with you does not appear.

## Install

You need the **Access code** from the owner: one line like `https://<server>#crl_<key>`.

1. In a terminal on the machine where the Cloudroom app runs (macOS, Windows or Linux):

   ```sh
   room-cli plugin install git:https://github.com/adejaimejr/cloudroom-limits.git@^0.1.0
   ```

   Check the source shown and confirm in the app. Installing runs this plugin's code with full trust; read it first, it is small. `npm` must be on your PATH (the install fetches one dependency, `zod`).
2. In the app, open **Settings > Plugins > Cloudroom limits** and paste the Access code into **Access code**. The field is secret: the app never shows it again.
3. Open the usage popover and pick **~/cloudroom limits**.

You also need to reach the owner's server from this machine (for a Tailscale server: Tailscale on and connected).

## Update

```sh
room-cli plugin update cloudroom-limits
```

## Uninstall

```sh
room-cli plugin uninstall cloudroom-limits
```

This removes the plugin and its stored Access code.

## Privacy

- The plugin talks **only** to the server in your Access code, with `GET <server>/api/member/limits`, sent with your key (one request per update, a refresh in the background every 5 minutes).
- The server answers only about **your own** usage: percent used and reset time per window. It never sends e-mails, other people's usage or the owner's tokens.
- The Access code is stored as a secret setting of this plugin, never logged, never shown in an error. No analytics, no other network calls.
- If the key is wrong or was replaced, the card says to sign in; ask the owner for a new code.

## How it works

The plugin registers a `provider-usage.v1` source.

- **Listing never uses the network.** The list of providers (only provider ids, nothing secret) is kept in memory and filled by a background refresh that the plugin starts itself: when it loads, every 5 minutes, and when the Access code changes. Until the first refresh ends, the list is empty. With no usable Access code (none, or refused), it holds one setup card that asks you to configure the plugin; it goes away when the list loads.
- **One request serves one update.** A read asks the server once and shares the answer between Claude, Codex and Cursor for 20 seconds. The route does **not** call any provider: it reads the local usage database of the owner's own server. So one request for all providers is not a collection of other resources, and it is cheaper than one request per provider.
- **Changing or removing the Access code** drops everything kept in memory (list and readings) at once. The plugin does not keep the old code to compare.
- Timeout 8 seconds, no redirects, nothing written to disk, only `fetch`: nothing depends on the operating system.
- When the owner's own account is used up in a window, that window shows one full row ("5h owner" or "7d owner") that counts down to when it comes back. The server says which window; the plugin does not guess.

## Development

```sh
npm install
npm test          # node --test, Node 22 or newer
npm run typecheck
```

MIT license.
