/**
 * Combined minimal UI extension (replaces Powerline Footer):
 * - prompt layout: blank / prompt (dark-grey bg) / blank / footer (no bg)
 * - one-line footer: path · branch · model · thinking · tps · context% ... statuses/working on the right
 * - publishes live/final tokens-per-second as status key "tps"
 */
import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

// ─── TPS tracking ─────────────────────────────────────────────────────────────
const STATUS_KEY = "tps";
// Extension statuses that stay hidden from the footer (tps is shown on the left).
const HIDDEN_STATUS_KEYS = new Set([STATUS_KEY, "sandbox"]);
const LIVE_UPDATE_MS = 250;

function formatTps(tps: number): string {
  if (tps >= 10000) return `${Math.round(tps / 1000)}k`;
  if (tps >= 1000) return `${(tps / 1000).toFixed(1)}k`;
  if (tps >= 100) return `${Math.round(tps)}`;
  if (tps >= 10) return `${tps.toFixed(0)}`;
  return `${tps.toFixed(1)}`;
}

/** `↑ input ↓ output tps`; either side is omitted when unknown. */
function formatTpsStatus(outputTps?: number, inputTps?: number): string {
  const parts: string[] = [];
  if (inputTps !== undefined && Number.isFinite(inputTps) && inputTps > 0) {
    parts.push(`↑ ${formatTps(inputTps)}`);
  }
  if (outputTps !== undefined && Number.isFinite(outputTps) && outputTps > 0) {
    parts.push(`↓ ${formatTps(outputTps)}`);
  }
  return parts.length > 0 ? `${parts.join(" ")} tps` : "";
}

/** `provider/id`, dropping a leading vendor segment from the id (openrouter/deepseek/x → openrouter/x). */
function formatModelLabel(model: any): string {
  if (!model) return "no-model";
  const provider = typeof model.provider === "string" ? model.provider : "";
  let id = typeof model.id === "string" && model.id ? model.id : model.name || "no-model";
  const slash = id.indexOf("/");
  if (slash !== -1) id = id.slice(slash + 1);
  return provider ? `${provider}/${id}` : id;
}

// ─── Editor chrome ────────────────────────────────────────────────────────────
const WRAPPED = Symbol.for("pi-minimal-editor.v5");
// Also claim the old minimal-editor's marker so its timers don't wrap us back.
const LEGACY_WRAPPED = Symbol.for("pi-minimal-editor.wrapped");
const SIBLING_CLEANED = Symbol.for("pi-minimal-editor.siblingCleaned.v5");
const ANSI = /\x1b\[[0-9;]*m/g;
const BORDER_CHARS = /^[\s─↑↓]+$/;
const BG_RESET = /\x1b\[(?:0|49)?m/g;
const sanitizeStatusText = (text: string): string =>
  text.replace(/[\r\n\t]/g, " ").replace(/ +/g, " ").trim();

const DARK_BG = "\x1b[48;2;47;51;58m"; // #2f333a
const LIGHT_BG = "\x1b[48;2;230;233;237m"; // #e6e9ed
const OLD_BGS = [DARK_BG, LIGHT_BG];

function backgroundFor(ctx: any): string {
  return ctx?.ui?.theme?.appearance === "light" ? LIGHT_BG : DARK_BG;
}

function isBorderLine(line: string): boolean {
  const plain = line.replace(ANSI, "");
  if (!/[─↑↓]/.test(plain)) return false;
  return BORDER_CHARS.test(plain);
}

function paintLine(line: string, width: number, bg: string): string {
  const visible = visibleWidth(line);
  const pad = " ".repeat(Math.max(0, width - visible));
  const content = line.replace(BG_RESET, (match) => `${match}${bg}`);
  return `${bg}${content}${pad}\x1b[0m`;
}

function removeOldBackground(line: string): string {
  let text = line;
  for (const bg of OLD_BGS) text = text.split(bg).join("");
  return text;
}

function fixEditorDock(tui: any, editor: any): void {
  const roots: any[] =
    typeof tui?.getMountedRoots === "function" ? tui.getMountedRoots() : [tui];
  const visited = new Set<any>();

  const visit = (node: any): boolean => {
    if (!node || typeof node !== "object" || visited.has(node)) return false;
    visited.add(node);
    const children = node.children;
    if (!Array.isArray(children)) return false;

    const editorContainer = children.find(
      (child: any) => Array.isArray(child?.children) && child.children.includes(editor),
    );
    if (editorContainer) {
      if (Array.isArray(node.entries)) {
        const entry = node.entries.find((e: any) => e?.component === editorContainer);
        if (entry && entry.minSize !== 3) entry.minSize = 3;
      }
      const index = children.indexOf(editorContainer);
      for (const sibling of children.slice(index + 1)) {
        if (!sibling || typeof sibling.render !== "function") continue;
        if (sibling[SIBLING_CLEANED]) continue;
        const originalRender = sibling.render.bind(sibling);
        sibling.render = (width: number) =>
          originalRender(width).map((line: string) => removeOldBackground(line));
        sibling[SIBLING_CLEANED] = true;
      }
      return true;
    }

    for (const child of children) {
      if (visit(child)) return true;
    }
    return false;
  };

  for (const root of roots) visit(root);
}

// ─── Footer ───────────────────────────────────────────────────────────────────
function shortCwd(cwd: string): string {
  const home = process.env.HOME;
  if (home && (cwd === home || cwd.startsWith(`${home}/`))) {
    return `~${cwd.slice(home.length)}`;
  }
  return cwd;
}

/** Active status indicator (working / retrying / compacting / branch summary), set by pi. */
function getIndicatorText(indicator: any, width: number): string {
  if (!indicator || typeof indicator.renderInBorder !== "function") return "";
  try {
    const rendered = String(indicator.renderInBorder(Math.max(1, width)) ?? "").trim();
    return rendered && rendered.replace(ANSI, "").trim() ? rendered : "";
  } catch {
    return "";
  }
}

/** Extension statuses from ctx.ui.setStatus(), excluding keys already shown on the left. */
function getExtensionStatusTexts(footerData: any): string[] {
  const statuses = footerData?.getExtensionStatuses?.();
  if (!statuses || typeof statuses.entries !== "function") return [];
  return Array.from(statuses.entries() as Iterable<[string, string]>)
    .filter(
      ([key, text]) =>
        !HIDDEN_STATUS_KEYS.has(key) && typeof text === "string" && text.trim() !== "",
    )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, text]) => sanitizeStatusText(text))
    .filter((text) => text !== "");
}

function installFooter(ctx: any, getActiveEditor: () => any): void {
  if (ctx.mode !== "tui" || !ctx.hasUI) return;
  ctx.ui.setFooter((tui: any, theme: any, footerData: any) => {
    const unsubscribe = footerData.onBranchChange(() => tui.requestRender());

    return {
      dispose() {
        unsubscribe();
      },
      invalidate() {},
      render(width: number): string[] {
        const sep = theme.fg("dim", " · ");
        const parts: string[] = [];

        const cwd = ctx.sessionManager?.getCwd?.() ?? ctx.cwd;
        if (cwd) parts.push(theme.fg("muted", shortCwd(cwd)));

        const branch = footerData.getGitBranch();
        if (branch) parts.push(theme.fg("dim", branch));

        const model = ctx.model;
        parts.push(theme.fg("dim", formatModelLabel(model)));

        const thinking = ctx.thinkingLevel;
        if (thinking && thinking !== "off") {
          parts.push(theme.fg("dim", thinking));
        }

        const tps = footerData.getExtensionStatuses?.().get(STATUS_KEY);
        if (tps) parts.push(theme.fg("muted", tps));

        const usage = ctx.getContextUsage?.();
        if (usage) {
          const pct = typeof usage.percent === "number" ? Math.round(usage.percent) : null;
          const label = pct === null ? "?" : `${pct}%`;
          const color =
            pct === null ? "dim" : pct > 90 ? "error" : pct > 70 ? "warning" : "dim";
          parts.push(theme.fg(color, label));
        }

        // Right side: working indicator (also retry/compaction/branch-summary) + extension statuses.
        const statusParts: string[] = [];
        const indicatorText = getIndicatorText(getActiveEditor()?.workingStatusIndicator, width);
        if (indicatorText) statusParts.push(indicatorText);
        statusParts.push(...getExtensionStatusTexts(footerData));
        const right = statusParts.join(sep);

        const left = ` ${parts.join(sep)}`;
        const maxWidth = Math.max(1, width);
        const minPadding = 2;
        const leftWidth = visibleWidth(left);
        const rightWidth = visibleWidth(right);

        let line = left;
        if (rightWidth > 0) {
          if (leftWidth + minPadding + rightWidth <= maxWidth) {
            line = left + " ".repeat(maxWidth - leftWidth - rightWidth) + right;
          } else {
            const availableForRight = maxWidth - leftWidth - minPadding;
            if (availableForRight > 0) {
              const truncatedRight = truncateToWidth(
                right,
                availableForRight,
                theme.fg("dim", "…"),
              );
              const truncatedWidth = visibleWidth(truncatedRight);
              line =
                left +
                " ".repeat(Math.max(0, maxWidth - leftWidth - truncatedWidth)) +
                truncatedRight;
            }
          }
        }

        return [truncateToWidth(line, maxWidth, theme.fg("dim", "…"))];
      },
    };
  });
}

function clearPowerlineWidgets(ctx: any): void {
  for (const key of [
    "powerline-top",
    "powerline-secondary",
    "powerline-status",
    "powerline-bash-transcript",
    "powerline-pending-send",
    "powerline-queue-preview",
    "powerline-last-prompt",
  ]) {
    try {
      ctx.ui.setWidget(key, undefined);
    } catch {}
  }
}

export default function (pi: ExtensionAPI) {
  // TPS state
  let active = false;
  let requestStartedAt = 0;
  let firstDeltaAt = 0;
  let deltaChars = 0;
  let lastLiveUpdate = 0;

  const resetTps = () => {
    active = false;
    requestStartedAt = 0;
    firstDeltaAt = 0;
    deltaChars = 0;
    lastLiveUpdate = 0;
  };

  pi.on("message_start", async (event, ctx) => {
    if (!ctx.hasUI) return;
    if (event.message.role !== "assistant") return;
    resetTps();
    active = true;
    requestStartedAt = Date.now();
  });

  pi.on("message_update", async (event, ctx) => {
    if (!ctx.hasUI || !active) return;
    const ev: any = event.assistantMessageEvent;
    const type = typeof ev?.type === "string" ? ev.type : "";
    if (!type.endsWith("_delta")) return;
    const delta = typeof ev?.delta === "string" ? ev.delta : "";
    if (!delta) return;

    const now = Date.now();
    if (!firstDeltaAt) firstDeltaAt = now;
    deltaChars += delta.length;

    if (now - lastLiveUpdate < LIVE_UPDATE_MS) return;
    lastLiveUpdate = now;
    const seconds = (now - firstDeltaAt) / 1000;
    if (seconds < 0.2) return;
    const tps = deltaChars / 4 / seconds;
    if (Number.isFinite(tps) && tps > 0) {
      ctx.ui.setStatus(STATUS_KEY, formatTpsStatus(tps));
    }
  });

  pi.on("message_end", async (event, ctx) => {
    if (!ctx.hasUI || !active) return;
    if (event.message.role !== "assistant") return;

    const endAt = Date.now();
    const decodeStart = firstDeltaAt || requestStartedAt;
    const seconds = (endAt - decodeStart) / 1000;
    const prefillSeconds = ((firstDeltaAt || endAt) - requestStartedAt) / 1000;
    const usage: any = event.message.usage;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    const promptTokens = num(usage?.input) + num(usage?.cacheRead) + num(usage?.cacheWrite);
    const inputTps =
      prefillSeconds > 0.05 && promptTokens > 0 ? promptTokens / prefillSeconds : undefined;
    const outputTokens = num(usage?.output);
    const tokens = outputTokens > 0 ? outputTokens : deltaChars / 4;

    resetTps();
    if (tokens > 0 && seconds > 0.05) {
      ctx.ui.setStatus(STATUS_KEY, formatTpsStatus(tokens / seconds, inputTps));
    }
  });

  // UI state
  let currentCtx: any = null;
  let activeEditor: any = null;
  let footerInstalled = false;
  let watcher: ReturnType<typeof setInterval> | null = null;
  let timers: ReturnType<typeof setTimeout>[] = [];

  const wrapEditor = (ctx: any) => {
    if (ctx.mode !== "tui" || !ctx.hasUI) return;
    const factory = ctx.ui.getEditorComponent?.();
    if (typeof factory === "function" && (factory as any)[WRAPPED]) return;

    const wrapper = (tui: any, theme: any, keybindings: any) => {
      const editor =
        typeof factory === "function"
          ? factory(tui, theme, keybindings)
          : new CustomEditor(tui, theme, keybindings, {
              paddingX: 0,
              autocompleteMaxVisible: 5,
              embedWorkingStatus: true,
            });
      activeEditor = editor;
      const originalRender = editor.render.bind(editor);
      editor.render = (width: number) => {
        try {
          fixEditorDock(tui, editor);
        } catch {}
        activeEditor = editor;
        const bg = backgroundFor(ctx);
        const blank = " ".repeat(Math.max(1, width));
        return originalRender(width).map((line, index) => {
          // Top border row stays blank; the working status now lives in the footer.
          if (index === 0) return blank;
          if (isBorderLine(line)) return blank;
          return paintLine(line, width, bg);
        });
      };
      return editor;
    };
    (wrapper as any)[WRAPPED] = true;
    (wrapper as any)[LEGACY_WRAPPED] = true;
    ctx.ui.setEditorComponent(wrapper);
  };

  const ensureWrapped = () => {
    if (!currentCtx) return;
    try {
      wrapEditor(currentCtx);
    } catch {}
  };

  const overlayPowerline = (ctx: any) => {
    if (!ctx || ctx.mode !== "tui" || !ctx.hasUI) return;
    if (!footerInstalled) {
      installFooter(ctx, () => activeEditor);
      footerInstalled = true;
    }
    clearPowerlineWidgets(ctx);
    ensureWrapped();
  };

  pi.on("session_start", async (_event, ctx) => {
    currentCtx = ctx;
    footerInstalled = false;
    ensureWrapped();
    // Run after Powerline Footer's session_start setup and re-apply after any
    // late editor/widget replacement.
    timers = [0, 120, 500, 1500].map((delay) =>
      setTimeout(() => {
        try {
          overlayPowerline(ctx);
        } catch {}
      }, delay),
    );
    if (watcher) clearInterval(watcher);
    watcher = setInterval(ensureWrapped, 1000);
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    currentCtx = null;
    activeEditor = null;
    footerInstalled = false;
    for (const timer of timers) clearTimeout(timer);
    timers = [];
    if (watcher) clearInterval(watcher);
    watcher = null;
    resetTps();
    try {
      ctx.ui.setStatus(STATUS_KEY, undefined);
    } catch {}
  });
}
