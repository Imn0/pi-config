import { createRequire } from "node:module";
   import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

   const GUARD = "/home/imno/.pi/agent/npm/node_modules/pi-sandbox/index.ts";
   const PI_SUBAGENTS = "/home/imno/.pi/agent/npm/node_modules/pi-subagents";

   export default function (pi: ExtensionAPI) {
     let registration: { dispose(): void } | undefined;
     let failure: string | undefined;

     pi.on("session_start", async (_event, ctx) => {
       try {
         const api = createRequire(`${PI_SUBAGENTS}/package.json`).resolve(
           "pi-subagents/required-child-extensions",
         );
         const { registerRequiredChildExtensions } = await import(api);
         registration?.dispose();
         registration = registerRequiredChildExtensions({
           sessionId: ctx.sessionManager.getSessionId(),
           extensions: [{ id: "pi-sandbox", path: GUARD }],
         });
         failure = undefined;
       } catch (error) {
         failure = `pi-sandbox not registered for children: ${(error as Error).message}`;
         throw error;
       }
     });

     const launches = new Set(["subagent", "subagent_workflow", "subagent_resume"]);
     pi.on("tool_call", (event) =>
       failure && launches.has(event.toolName) ? { block: true, reason: failure } : undefined,
     );
     pi.on("session_shutdown", () => registration?.dispose());
   }
