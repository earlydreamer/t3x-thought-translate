// DOM extraction and event helpers for t3x-thought-translate.
// Loaded as part of `entries.web` inside `new Function("host", ...)`. Do NOT use import/export.

const EXPAND_WAIT_MS = 4000;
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

// Note: French uses "Réflexion" for both active Thinking and completed Thought states
// (프랑스어 Réflexion은 진행/완료 동형이므로 정적 .chat-markdown 유무로 추가 판별).
const THINKING_LABEL_RE =
  /^(?:Thinking|생각\s*중|추론\s*중|思考中|正在思考|Denkt nach|Pensando|Réflexion|Myślenie|Думает|Tänker)(?:$|[\s:·,()\[\]])/i;

const FRENCH_REFLEXION_RE = /^Réflexion(?:$|[\s:·,()\[\]])/i;

const THOUGHT_LABEL_RE =
  /^(?:Thought|Thinking|생각(?:\s*중)?|추론\s*중|思考中?|正在思考|已思考|Denkt nach|Gedanke|Pensando|Razonamiento|Raciocínio|Réflexion|Myślenie|Myśl|Думает|Размышление|Tänker|Tanke)$/i;

const DETAIL_STATUS_TEXT_RE =
  /^(?:Loading output[….]*|Output is no longer available\.?|Couldn['’]t load output:|No output\.?|출력을 불러오는 중[….]*|正在加载输出[….]*|出力を読み込んでいます[….]*|Ausgabe wird geladen[….]*|Cargando la salida[….]*|Chargement de la sortie[….]*|Wczytywanie wyjścia[….]*|Carregando a saída[….]*|Загрузка вывода[….]*|Läser in utdata[….]*)/i;

function getOwnerDocument(el) {
  return el?.ownerDocument || (typeof document !== "undefined" ? document : null);
}

function getBubbleHeader(row) {
  if (!row) return null;
  const toggleBtn = row.querySelector?.(':scope > div[role="button"][aria-controls]');
  if (toggleBtn) return toggleBtn;
  // T3 Code 0.1.18 WorkLogLine `beside` nests the clickable toggle one level inside the header row.
  const nestedToggle = row.querySelector?.(':scope > div > div[role="button"][aria-controls]');
  if (nestedToggle?.parentElement && !nestedToggle.parentElement.hasAttribute?.("data-t3x-tt")) {
    return nestedToggle.parentElement;
  }
  for (const child of row.children || []) {
    if (child.tagName === "DIV" && !child.hasAttribute?.("data-t3x-tt")) {
      return child;
    }
  }
  return null;
}

function getBubbleToggle(row, header) {
  const hdr = header || getBubbleHeader(row);
  if (!hdr) return null;
  if (
    hdr.getAttribute?.("role") === "button" ||
    hdr.hasAttribute?.("aria-controls") ||
    hdr.hasAttribute?.("aria-expanded")
  ) {
    return hdr;
  }
  return (
    hdr.querySelector?.(':scope > div[role="button"][aria-controls]') ||
    hdr.querySelector?.(':scope > div[aria-expanded]') ||
    hdr
  );
}

function getDetailsWrap(row, header) {
  const hdr = header || getBubbleHeader(row);
  if (!hdr) return null;
  const toggle = getBubbleToggle(row, hdr);
  const detailsId =
    toggle?.getAttribute?.("aria-controls") || hdr.getAttribute?.("aria-controls");
  if (detailsId) {
    const doc = getOwnerDocument(row) || getOwnerDocument(hdr);
    return doc?.getElementById?.(detailsId) || null;
  }
  let el = hdr.nextElementSibling;
  while (el) {
    if (el.tagName === "DIV" && !el.hasAttribute?.("data-t3x-tt")) {
      return el;
    }
    el = el.nextElementSibling;
  }
  return null;
}

function isBubbleExpanded(row, header) {
  const hdr = header || getBubbleHeader(row);
  if (!hdr) return false;
  const toggle = getBubbleToggle(row, hdr);
  if (toggle?.hasAttribute?.("aria-expanded")) {
    return toggle.getAttribute("aria-expanded") === "true";
  }
  // Non-toggleable active reasoning rows render their streaming body directly without aria-expanded.
  return Boolean(getDetailsWrap(row, hdr));
}

function hasLiveActivityIndicator(el) {
  return Boolean(el?.querySelector?.(".live-tool-shine, .live-activity-focus"));
}

function hasStreamingMarkdown(container) {
  return Boolean(container?.querySelector?.("[data-streaming]"));
}

function isBubbleThinking(rowOrHeader, maybeHeader) {
  const row = maybeHeader !== undefined ? rowOrHeader : null;
  const header = maybeHeader !== undefined ? maybeHeader : rowOrHeader;
  if (!header) return false;
  const toggle = getBubbleToggle(row, header);
  const targetRow = row || header.parentElement;
  const detailsWrap = targetRow ? getDetailsWrap(targetRow, header) : null;
  if (detailsWrap && hasStreamingMarkdown(detailsWrap)) {
    return true;
  }
  if (toggle && !toggle.hasAttribute?.("aria-expanded") && detailsWrap) {
    return true;
  }
  const hasStaticMarkdown =
    Boolean(detailsWrap?.querySelector?.(".chat-markdown")) &&
    !hasStreamingMarkdown(detailsWrap);
  const matchesThinkingLabel = (value) => {
    if (!value || !THINKING_LABEL_RE.test(value)) return false;
    if (FRENCH_REFLEXION_RE.test(value) && hasStaticMarkdown) return false;
    return true;
  };
  const ariaLabel = (
    toggle?.getAttribute?.("aria-label") ||
    header.getAttribute?.("aria-label") ||
    ""
  ).trim();
  if (matchesThinkingLabel(ariaLabel)) {
    return true;
  }
  const labelText = (extractTextFromHidden(header) || "").trim();
  return matchesThinkingLabel(labelText);
}

function collectRawNodeText(node) {
  if (!node) return "";
  if (typeof node.textContent === "string") return node.textContent;
  if (typeof node.innerText === "string") return node.innerText;
  let out = "";
  for (const child of node.childNodes || []) {
    if (!child) continue;
    if (child.nodeType === 3) out += child.nodeValue || "";
    else if (child.nodeType === 1) out += collectRawNodeText(child);
  }
  return out;
}

function elementHasClass(el, token) {
  if (el?.classList?.contains?.(token)) return true;
  const cls = typeof el?.className === "string" ? el.className : "";
  if (!cls) return false;
  return new RegExp(`(?:^|\\s)${token}(?:\\s|$)`).test(cls);
}

// Skip TurnItemDetailStatus lazy-fetch placeholders so they are never sent for translation
// (지연 로딩 상태 문구는 클래스·문구 동시 일치 시에만 제외해 일반 본문 오탐 방지).
function isDetailStatusPlaceholder(el) {
  if (!el || el.nodeType !== 1) return false;
  if (String(el.tagName || "").toUpperCase() !== "DIV") return false;
  if (elementHasClass(el, "chat-markdown")) return false;
  const isStatusClass =
    (elementHasClass(el, "text-muted-foreground") && elementHasClass(el, "italic")) ||
    elementHasClass(el, "text-destructive");
  if (!isStatusClass) return false;
  const raw = collectRawNodeText(el).replace(/\s+/g, " ").trim();
  return DETAIL_STATUS_TEXT_RE.test(raw);
}

function containsDetailStatusPlaceholder(el) {
  if (!el || el.nodeType !== 1) return false;
  if (isDetailStatusPlaceholder(el)) return true;
  for (const child of el.children || el.childNodes || []) {
    if (child?.nodeType === 1 && containsDetailStatusPlaceholder(child)) {
      return true;
    }
  }
  return false;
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
        isDetailStatusPlaceholder(el) ||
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
    if (isDetailStatusPlaceholder(child)) continue;
    const extracted = extractTextFromHidden(child);
    const text =
      extracted ||
      (!containsDetailStatusPlaceholder(child) && typeof child.innerText === "string"
        ? child.innerText.trim()
        : "");
    if (text) parts.push(text);
  }

  return parts.join("\n\n").trim();
}

function getLiveThoughtSource(btn) {
  if (!btn) return null;
  const clamp = btn.querySelector?.("span.line-clamp-4");
  if (clamp) {
    const text =
      extractTextFromHidden(clamp) ||
      (typeof clamp.innerText === "string" ? clamp.innerText.trim() : "");
    if (text) {
      return { kind: "clamp", el: clamp, text };
    }
  }
  for (const el of btn.querySelectorAll?.(".chat-markdown") || []) {
    if (el.closest?.('[aria-hidden="true"]') || el.closest?.("[data-t3x-tt]") != null) {
      continue;
    }
    const text =
      extractTextFromHidden(el) ||
      (typeof el.innerText === "string" ? el.innerText.trim() : "");
    if (text && !THOUGHT_LABEL_RE.test(text)) {
      return { kind: "inline", el, text };
    }
  }
  return null;
}

function extractLiveThoughtText(btn) {
  return getLiveThoughtSource(btn)?.text || "";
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
  if (THOUGHT_LABEL_RE.test(text)) {
    return "";
  }
  return text;
}

function isNearViewport(el) {
  if (!el || typeof el.getBoundingClientRect !== "function") return true;
  const view =
    el.ownerDocument?.defaultView || (typeof window !== "undefined" ? window : null);
  if (!view) return true;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const vh = view.innerHeight || 900;
  return rect.bottom >= -200 && rect.top <= vh + 400;
}

function isStandaloneBodyLive(bodyEl) {
  if (!bodyEl || !bodyEl.isConnected) return false;
  if (hasStreamingMarkdown(bodyEl)) return true;
  let cur = bodyEl.parentElement;
  for (let i = 0; i < 6 && cur; i += 1) {
    if (hasLiveActivityIndicator(cur)) return true;
    const prev = cur.previousElementSibling;
    if (prev && hasLiveActivityIndicator(prev)) return true;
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

    const MO =
      row?.ownerDocument?.defaultView?.MutationObserver ||
      (typeof MutationObserver === "function" ? MutationObserver : null);
    if (typeof MO === "function") {
      localObserver = new MO(() => {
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
