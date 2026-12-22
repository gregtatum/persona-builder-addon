// @ts-check
/**
 * @import {NeedleTarget} from "./@types"
 *
 * Working out where the needle sits in the haystack.
 *
 * The selector has to resolve against the *saved* HTML, not the live page.
 * SingleFile does not hand back the tree it was given: it drops scripts, and
 * with `removeFrames` every iframe disappears, which shifts the sibling index
 * of everything after it. `removeHiddenElements` deletes nodes outright and
 * `compressHTML` drops whitespace text nodes; neither is enabled today, but a
 * selector computed against the live DOM would break silently the day one is.
 *
 * So: stamp a marker attribute on the element, let it ride through
 * serialization, then compute the selector from the parsed output and strip
 * the marker back out. The marker never reaches the stored HTML — an attribute
 * sitting on the one element holding the answer is a tell in a test about
 * finding the answer.
 */

export const MARKER_ATTRIBUTE = "data-nh-target";

/** Longest element text kept as evidence or as a target description. */
const TEXT_LIMIT = 1200;

/** Elements that read as a self-contained passage, nearest-first. */
const BLOCK_TAGS = new Set([
  "p",
  "li",
  "td",
  "th",
  "caption",
  "blockquote",
  "pre",
  "figcaption",
  "dt",
  "dd",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "article",
  "section",
  "main",
  "div",
  "body",
]);

/**
 * A token unique enough that stripping it back out cannot hit anything else.
 * @returns {string}
 */
export function makeMarkerToken() {
  const random = Math.random().toString(36).slice(2, 10);
  return `nh${Date.now().toString(36)}${random}`;
}

/**
 * @param {string} value
 * @returns {string}
 */
function cssEscape(value) {
  const css = /** @type {{ escape?: (value: string) => string }} */ (
    /** @type {any} */ (globalThis).CSS
  );
  if (css && typeof css.escape === "function") {
    return css.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
}

/**
 * @param {string} value
 * @returns {string}
 */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Collapse whitespace and cap the length, so one captured paragraph cannot
 * become a megabyte of minified text.
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function normalizeText(value) {
  const collapsed = (value || "").replace(/\s+/g, " ").trim();
  return collapsed.length > TEXT_LIMIT ? `${collapsed.slice(0, TEXT_LIMIT)}…` : collapsed;
}

/**
 * Readable text for an element, including the cases that have none: an image
 * answer has alt text, a form field has a value.
 * @param {Element} element
 * @returns {string}
 */
export function describeElementText(element) {
  const text = normalizeText(element.textContent);
  if (text) {
    return text;
  }
  const attributeFallbacks = ["alt", "value", "title", "aria-label", "placeholder"];
  for (const attribute of attributeFallbacks) {
    const value = normalizeText(element.getAttribute(attribute));
    if (value) {
      return value;
    }
  }
  if (element instanceof HTMLSelectElement) {
    return normalizeText(element.selectedOptions?.[0]?.textContent);
  }
  return "";
}

/**
 * The nearest ancestor that reads as a passage, for use as evidence.
 * @param {Node | null} node
 * @returns {Element | null}
 */
export function findBlockAncestor(node) {
  /** @type {Element | null} */
  let element =
    node && node.nodeType === Node.ELEMENT_NODE
      ? /** @type {Element} */ (node)
      : node?.parentElement || null;
  while (element) {
    if (BLOCK_TAGS.has(element.localName)) {
      return element;
    }
    element = element.parentElement;
  }
  return null;
}

/**
 * @param {Element} element
 * @param {Document} doc
 * @returns {string | null}
 */
function selectorFromId(element, doc) {
  const id = element.getAttribute("id");
  if (!id) {
    return null;
  }
  const selector = `#${cssEscape(id)}`;
  try {
    return doc.querySelectorAll(selector).length === 1 ? selector : null;
  } catch {
    return null;
  }
}

/**
 * A positional path from the document element down. Unambiguous in any
 * document, at the cost of being long.
 * @param {Element} element
 * @returns {string}
 */
function pathSelector(element) {
  /** @type {string[]} */
  const parts = [];
  /** @type {Element | null} */
  let node = element;
  while (node) {
    /** @type {Element} */
    const current = node;
    /** @type {Element | null} */
    const parent = current.parentElement;
    if (!parent) {
      parts.unshift(current.localName);
      break;
    }
    const sameTag = Array.from(parent.children).filter(
      (child) => child.localName === current.localName
    );
    parts.unshift(
      sameTag.length === 1
        ? current.localName
        : `${current.localName}:nth-of-type(${sameTag.indexOf(current) + 1})`
    );
    node = parent;
  }
  return parts.join(" > ");
}

/**
 * @param {Document} doc
 * @param {string} selector
 * @param {Element} element
 * @returns {boolean}
 */
function resolvesTo(doc, selector, element) {
  try {
    return doc.querySelector(selector) === element;
  } catch {
    return false;
  }
}

/**
 * A selector for `element` within its own document, or null if none could be
 * verified. Verified means: running it against the document returns this exact
 * element, so a selector that is recorded is a selector that works.
 * @param {Element} element
 * @returns {string | null}
 */
export function computeSelector(element) {
  const doc = element.ownerDocument;
  if (!doc) {
    return null;
  }
  const byId = selectorFromId(element, doc);
  if (byId && resolvesTo(doc, byId, element)) {
    return byId;
  }
  const path = pathSelector(element);
  return path && resolvesTo(doc, path, element) ? path : null;
}

/**
 * @param {Element} element
 * @returns {NeedleTarget | null}
 */
export function describeTarget(element) {
  const selector = computeSelector(element);
  if (!selector) {
    return null;
  }
  return {
    selector,
    tag: element.localName,
    text: describeElementText(element),
  };
}

/**
 * Find the marked element in serialized HTML and describe where it sits.
 * Returns null when the element did not survive capture, which is the honest
 * answer — better than a selector pointing at whatever took its place.
 * @param {string} html
 * @param {string} token
 * @returns {NeedleTarget | null}
 */
export function findTargetInHtml(html, token) {
  let doc;
  try {
    doc = new DOMParser().parseFromString(html, "text/html");
  } catch {
    return null;
  }
  const element = doc.querySelector(`[${MARKER_ATTRIBUTE}="${token}"]`);
  if (!element) {
    return null;
  }
  // Remove the marker before measuring, so the selector describes the element
  // as it will be stored rather than as it was tagged.
  element.removeAttribute(MARKER_ATTRIBUTE);
  return describeTarget(element);
}

/**
 * Remove the marker attribute from serialized HTML.
 *
 * A string replace rather than a DOMParser round trip: re-serializing a
 * multi-megabyte capture risks changing bytes we have no reason to touch, and
 * the token is unique by construction.
 * @param {string} html
 * @param {string} token
 * @returns {string}
 */
export function stripMarker(html, token) {
  const pattern = new RegExp(
    `\\s*${MARKER_ATTRIBUTE}=("|')${escapeRegExp(token)}\\1`,
    "g"
  );
  return html.replace(pattern, "");
}

/**
 * Check a target computed from the live DOM against the HTML that will
 * actually be served, and return it only if it holds there.
 *
 * Needed on the path where a page was already captured: the stored haystack is
 * the older snapshot, so a selector taken from the live page may point
 * somewhere else in it, or nowhere. Returning null loses the sidecar for that
 * question, which is the right trade against recording a selector that
 * silently indicates the wrong element.
 * @param {string | undefined} html
 * @param {NeedleTarget | null | undefined} target
 * @returns {NeedleTarget | null}
 */
export function verifyTarget(html, target) {
  if (!html || !target?.selector) {
    return null;
  }
  let doc;
  try {
    doc = new DOMParser().parseFromString(html, "text/html");
  } catch {
    return null;
  }
  let element;
  try {
    element = doc.querySelector(target.selector);
  } catch {
    return null;
  }
  if (!element || element.localName !== target.tag) {
    return null;
  }
  const text = describeElementText(element);
  if (target.text && text !== target.text) {
    return null;
  }
  return { selector: target.selector, tag: element.localName, text };
}
