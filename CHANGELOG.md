# Changelog

## 0.1.2

- Without a usable Access code (none, or refused by the server), the usage popover lists one "cloudroom limits" card that says to configure the plugin. It goes away once the list is loaded. No network is used for it.

## 0.1.1

- Listing providers no longer uses the network: a background refresh (at start, every 5 minutes, when the Access code changes) fills an in-memory list.
- Changing or removing the Access code drops the list and the readings at once.
- Needs a server whose limits route marks the owner's used-up window itself (`owner_exhausted` and `owner_resets_at` per window); the window is no longer guessed from the time left.
- Documented: the route calls no provider, so one request serving all providers is not a collection of other resources.

## 0.1.0

- First release.
- Shows your share of the owner's Claude, Codex and Cursor limits in the Cloudroom usage popover, under "~/cloudroom limits".
- One secret setting, "Access code" (`https://<server>#crl_<key>`).
- When the owner's own account is used up, a full row "5h owner" or "7d owner" counts down to when it comes back.
