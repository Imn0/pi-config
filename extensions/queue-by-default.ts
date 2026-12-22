/**
 * Enter while the agent is working queues the message as a follow-up instead of
 * steering it into the current run. Ctrl+Enter (see interrupt-send.ts) aborts
 * and sends the queue immediately.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.on("input", async (event, ctx) => {
    if (event.source !== "interactive") return;
    if (event.streamingBehavior !== "steer") return;
    if (!ctx.hasUI) return;

    const text = event.text.trim();
    // Slash commands / skills / prompt templates and ! bash keep Pi's native path.
    if (!text || text.startsWith("/") || text.startsWith("!")) return;

    const content = event.images?.length
      ? [{ type: "text", text: event.text }, ...event.images]
      : event.text;

    pi.sendUserMessage(content as any, { deliverAs: "followUp" });
    ctx.ui.notify("Queued · Ctrl+Enter to send now", "info");
    return { action: "handled" };
  });
}
