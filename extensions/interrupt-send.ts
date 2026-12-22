/**
 * Ctrl+Enter / /send-now: abort the current run and immediately send the
 * queued messages plus any editor draft. Pi's abort path restores queued
 * messages to the editor, so we capture that combined text and send it once
 * the run has settled.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  let pending: string | null = null;

  async function sendNow(ctx: any) {
    if (!ctx.hasUI) return;

    if (ctx.isIdle()) {
      const text = ctx.ui.getEditorText().trim();
      if (!text) return;
      ctx.ui.setEditorText("");
      pi.sendUserMessage(text, { expandPromptTemplates: true });
      return;
    }

    // Aborting restores queued messages into the editor, combined with the
    // current draft. Capture that text before clearing it.
    ctx.abort();
    const text = ctx.ui.getEditorText().trim();
    if (!text) return;
    ctx.ui.setEditorText("");
    pending = text;
  }

  pi.registerShortcut("ctrl+enter", {
    description: "Abort current run and send queued/draft messages now",
    handler: async (ctx) => {
      await sendNow(ctx);
    },
  });

  pi.registerCommand("send-now", {
    description: "Abort current run and send queued/draft messages now",
    handler: async (_args, ctx) => {
      await sendNow(ctx);
    },
  });

  pi.on("agent_settled", async () => {
    if (pending === null) return;
    const text = pending;
    pending = null;
    pi.sendUserMessage(text, { expandPromptTemplates: true });
  });

  pi.on("session_shutdown", async () => {
    pending = null;
  });
}
