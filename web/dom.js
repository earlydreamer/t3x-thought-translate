// DOM extraction and event helpers for t3x-thought-translate.
// Loaded as part of `entries.web` inside `new Function("host", ...)`. Do NOT use import/export.

const EXPAND_WAIT_MS = 2000;
const TOKEN_PAINT_INTERVAL_MS = 40;

const PARAGRAPH_TAGS = new Set([
  "P",
  "PRE",
  "BLOCKQUOTE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
]);

const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "LI",
  "PRE",
  "BLOCKQUOTE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "TR",
]);

const THINKING_LABEL_RE =
  /^(?:Thinking|생각\s*중|추론\s*중|思考中|正在思考|Denkt nach|Pensando|Réflexion|Myślenie|Думает|Tänker)(?:$|[\s:·,()\[\]])/i;

function getBubbleHeader(row) {
  if (!row) return null;
  const toggleBtn = row.querySelector(':scope > div[role="button"][aria-controls]');
  if (toggleBtn) return toggleBtn;
  for (const child of row.children) {
    if (child.tagName === "DIV" && !child.hasAttribute("data-t3x-tt")) {
      return child;
    }
  }
  return null;
}

function getDetailsWrap(row, header) {
  const hdr = header || getBubbleHeader(row);
  if (!hdr) return null;
  const detailsId = hdr.getAttribute("aria-controls");
  if (detailsId) {
    return document.getElementById(detailsId);
  }
  let el = hdr.nextElementSibling;
  while (el) {
    if (el.tagName === "DIV" && !el.hasAttribute("data-t3x-tt")) {
      return el;
    }
    el = el.nextElementSibling;
  }
  return null;
}

function isBubbleExpanded(row, header) {
  const hdr = header || getBubbleHeader(row);
  if (!hdr) return false;
  if (hdr.hasAttribute("aria-expanded")) {
    return hdr.getAttribute("aria-expanded") === "true";
  }
  // Non-toggleable active reasoning rows render their streaming body directly without aria-expanded.
  return Boolean(getDetailsWrap(row, hdr));
}

function isBubbleThinking(rowOrHeader, maybeHeader) {
  const row = maybeHeader !== undefined ? rowOrHeader : null;
  const header = maybeHeader !== undefined ? maybeHeader : rowOrHeader;
  if (!header) return false;
  if (!header.hasAttribute("aria-expanded")) {
    const targetRow = row || header.parentElement;
    if (targetRow && getDetailsWrap(targetRow, header)) {
      return true;
    }
  }
  const ariaLabel = (header.getAttribute("aria-label") || "").trim();
  if (THINKING_LABEL_RE.test(ariaLabel)) {
    return true;
  }
  const labelText = (extractTextFromHidden(header) || "").trim();
  return THINKING_LABEL_RE.test(labelText);
}

const SKIP_HIDDEN_TEXT_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "SVG",
  "BUTTON",
]);

const STRUCTURAL_ONLY_TAGS = new Set([
  "UL",
  "OL",
  "DL",
  "TABLE",
  "THEAD",
  "TBODY",
  "TFOOT",
  "TR",
]);

function extractTextFromHidden(node) {
  if (!node) return "";
  let out = "";
  const isSkippableElement = (el) => {
    const tag = String(el.tagName || "").toUpperCase();
    return Boolean(
      el.hasAttribute?.("data-t3x-tt") ||
        el.hasAttribute?.("hidden") ||
        el.getAttribute?.("aria-hidden") === "true" ||
        SKIP_HIDDEN_TEXT_TAGS.has(tag),
    );
  };
  const findNextMeaningfulSibling = (siblings, fromIdx) => {
    for (let j = fromIdx + 1; j < siblings.length; j += 1) {
      const sib = siblings[j];
      if (!sib) continue;
      if (sib.nodeType === 3) {
        if (/^[ \t\r\n]*$/.test(sib.nodeValue || "")) continue;
        return sib;
      }
      if (sib.nodeType === 1 && !isSkippableElement(sib)) {
        return sib;
      }
    }
    return null;
  };
  const ensureBreak = (doubleBreak) => {
    if (!out) return;
    out = out.replace(/(?:\r?\n[ \t]+|[ \t]+)$/g, "");
    if (!out) return;
    if (doubleBreak) {
      if (!out.endsWith("\n\n")) {
        out += out.endsWith("\n") ? "\n" : "\n\n";
      }
    } else if (!out.endsWith("\n")) {
      out += "\n";
    }
  };
  const walk = (el, inPre = false) => {
    const parentTag = String(el.tagName || "").toUpperCase();
    const children = el.childNodes || [];
    for (let idx = 0; idx < children.length; idx += 1) {
      const child = children[idx];
      if (!child) continue;
      if (child.nodeType === 3) {
        let val = child.nodeValue || "";
        if (!inPre) {
          if (/^[ \t\r\n]+$/.test(val)) {
            if (
              STRUCTURAL_ONLY_TAGS.has(parentTag) ||
              !out ||
              /\s$/.test(out)
            ) {
              continue;
            }
            const nextSib = findNextMeaningfulSibling(children, idx);
            if (!nextSib) continue;
            if (/[\r\n]/.test(val)) {
              if (nextSib.nodeType === 1) {
                const nextTag = String(nextSib.tagName || "").toUpperCase();
                if (
                  nextTag === "BR" ||
                  nextTag === "TD" ||
                  nextTag === "TH" ||
                  PARAGRAPH_TAGS.has(nextTag) ||
                  BLOCK_TAGS.has(nextTag) ||
                  STRUCTURAL_ONLY_TAGS.has(nextTag)
                ) {
                  continue;
                }
              }
              out += " ";
              continue;
            }
          } else {
            if (
              (!out || out.endsWith("\n")) &&
              /^[ \t]*[\r\n]/.test(val)
            ) {
              val = val.replace(/^[ \t\r\n]+/, "");
            }
            if (
              /\r?\n[ \t]*$/.test(val) &&
              !findNextMeaningfulSibling(children, idx)
            ) {
              val = val.replace(/(?:\r?\n[ \t]*)+$/, "");
            }
          }
        }
        out += val;
      } else if (child.nodeType === 1) {
        const tag = String(child.tagName || "").toUpperCase();
        if (isSkippableElement(child)) {
          continue;
        }
        if (tag === "BR") {
          out += "\n";
          continue;
        }
        if (tag === "TD" || tag === "TH") {
          const cellText = extractTextFromHidden(child);
          if (cellText) {
            if (out && !/\s$/.test(out)) {
              out += " ";
            }
            out += cellText;
          }
          continue;
        }
        const isPara = PARAGRAPH_TAGS.has(tag);
        const isBlock = BLOCK_TAGS.has(tag);
        if (isPara) ensureBreak(true);
        else if (isBlock) ensureBreak(false);
        walk(child, inPre || tag === "PRE");
        if (isPara) ensureBreak(true);
        else if (isBlock) ensureBreak(false);
      }
    }
  };
  walk(node, String(node.tagName || "").toUpperCase() === "PRE");
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

function extractReasoningText(detailsWrap) {
  if (!detailsWrap) return "";
  const parts = [];

  for (const child of detailsWrap.children || []) {
    if (child.hasAttribute?.("data-t3x-tt")) continue;
    const text =
      extractTextFromHidden(child) ||
      (typeof child.innerText === "string" ? child.innerText.trim() : "");
    if (text) parts.push(text);
  }

  return parts.join("\n\n").trim();
}

function extractLiveThoughtText(btn) {
  if (!btn) return "";
  const clamp = btn.querySelector("span.line-clamp-4");
  if (!clamp) return "";
  return (
    extractTextFromHidden(clamp) ||
    (typeof clamp.innerText === "string" ? clamp.innerText.trim() : "")
  );
}

function getCollapsedSummaryEl(header) {
  if (!header) return null;
  const p = header.querySelector("p");
  if (!p) return null;
  for (const child of p.children) {
    if (child.tagName === "SPAN" && !child.hasAttribute("data-t3x-tt")) {
      return child;
    }
  }
  return null;
}

function extractCollapsedSummaryText(header) {
  const span = getCollapsedSummaryEl(header);
  if (!span) return "";
  const text = (extractTextFromHidden(span) || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (/^(Thought|Thinking|思考中|已思考|생각\s*중|추론\s*중)$/i.test(text)) {
    return "";
  }
  return text;
}

function isNearViewport(el) {
  if (!el || typeof el.getBoundingClientRect !== "function") return true;
  if (typeof window === "undefined") return true;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const vh = window.innerHeight || 900;
  return rect.bottom >= -200 && rect.top <= vh + 400;
}

function isStandaloneBodyLive(bodyEl) {
  if (!bodyEl || !bodyEl.isConnected) return false;
  let cur = bodyEl.parentElement;
  for (let i = 0; i < 6 && cur; i += 1) {
    if (cur.querySelector(".live-tool-shine")) return true;
    const prev = cur.previousElementSibling;
    if (prev && prev.querySelector?.(".live-tool-shine")) return true;
    cur = cur.parentElement;
  }
  return false;
}

function stopEvent(e) {
  e.stopPropagation();
}

function createTokenPaintThrottle(fn) {
  let lastPaint = 0;
  let timer = null;
  let latestArgs = null;
  const invoke = () => {
    timer = null;
    lastPaint = Date.now();
    const args = latestArgs;
    latestArgs = null;
    if (args) fn(...args);
  };
  return {
    push(...args) {
      latestArgs = args;
      const elapsed = Date.now() - lastPaint;
      if (elapsed >= TOKEN_PAINT_INTERVAL_MS) {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        invoke();
      } else if (timer === null) {
        timer = setTimeout(invoke, TOKEN_PAINT_INTERVAL_MS - elapsed);
      }
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      latestArgs = null;
    },
  };
}

function waitForBubbleContent(row, timeoutMs = EXPAND_WAIT_MS) {
  return new Promise((resolve) => {
    const check = () => {
      const header = getBubbleHeader(row);
      const detailsWrap = getDetailsWrap(row, header);
      const text = extractReasoningText(detailsWrap);
      if (detailsWrap && text) {
        return { detailsWrap, text };
      }
      return null;
    };

    const immediate = check();
    if (immediate) {
      resolve(immediate);
      return;
    }

    let settled = false;
    let pollTimer = null;
    let deadlineTimer = null;
    let localObserver = null;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      clearTimeout(deadlineTimer);
      localObserver?.disconnect();
      resolve(value);
    };

    if (typeof MutationObserver === "function") {
      localObserver = new MutationObserver(() => {
        const hit = check();
        if (hit) finish(hit);
      });
      localObserver.observe(row, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    pollTimer = setInterval(() => {
      const hit = check();
      if (hit) finish(hit);
    }, 60);

    deadlineTimer = setTimeout(() => {
      finish(check());
    }, timeoutMs);
  });
}
