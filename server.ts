import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { accessCodeIssue } from "./src/access-code.ts";
import { createRefresher } from "./src/background.ts";
import { createClient } from "./src/client.ts";
import { usageFetchMethod, usageListMethod, usageSourceRpcContract } from "./src/usage-contract.ts";

const CONFIGURE_HINT = "Paste the Access code the owner sent you in Settings > Plugins > Cloudroom limits.";
const GROUP_LABEL = "cloudroom limits";

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    accessCode: {
      type: "string",
      label: "Access code",
      description: "The code the owner sent you: https://<server>#crl_<key>. It only lets this app read your own usage.",
      secret: true,
      experimental_schema: z.string().refine((value) => accessCodeIssue(value) === null, {
        message: "Not a valid Access code. Paste it exactly as the owner sent it.",
      }),
    },
  });

  const client = createClient({ getCode: async () => (await settings.get()).accessCode });
  if (!(await settings.get()).accessCode) bb.status.needsConfiguration(CONFIGURE_HINT);

  // The list the app asks for is read from memory only. This background loop fills it: at start, every 5 minutes, and when the code changes.
  // The Access code is not kept to compare: the settings change event tells us, and everything learned with the old code is dropped at once.
  const refresher = createRefresher(() => client.refreshInventory());
  settings.onChange((next, prev) => {
    if (next.accessCode === prev.accessCode) return;
    client.reset();
    refresher.kick();
  });
  bb.background.service("refresh-inventory", { start: (signal) => refresher.run(signal) });

  bb.rpc.register(
    usageSourceRpcContract,
    {
      [usageListMethod]: async () => ({
        label: GROUP_LABEL,
        resources: (await client.listResources()).map((resource) => ({
          id: resource.id,
          providerId: resource.providerId,
          label: GROUP_LABEL,
          accountKey: null,
          scope: { kind: "shared" as const },
        })),
      }),
      [usageFetchMethod]: async ({ resourceId, refresh }) => client.getResource(resourceId, refresh),
    },
    {
      experimental_discoverable: true,
      experimental_description:
        "Shared usage of the owner's plan, read from the owner's own server. The inventory is read from memory (refreshed in the background); one request to the owner's server serves all resources of a refresh, and that route calls no provider.",
    },
  );
}
