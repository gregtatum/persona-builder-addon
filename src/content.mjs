// @ts-check
/**
 * @import {CaptureResult} from "./@types"
 */
import {
  MARKER_ATTRIBUTE,
  describeTarget,
  findBlockAncestor,
  findTargetInHtml,
  makeMarkerToken,
  normalizeText,
  stripMarker,
} from "./selector.mjs";

/**
 * @param {any} message
 * @param {...any} rest
 */
export function log(message, ...rest) {
  console.log("[needle]", message, ...rest);
}

/** @type {Promise<any> | null} */
let singleFilePromise = null;

async function getSingleFile() {
  if (!singleFilePromise) {
    const { promise, resolve, reject } = Promise.withResolvers();
    singleFilePromise = promise;

    try {
      await import(browser.runtime.getURL("vendor/singlefile/single-file.js"));
      // @ts-expect-error - This is placed as a global.
      resolve(globalThis.singlefile);
    } catch (error) {
      reject(error);
    }
  }
  return singleFilePromise;
}

/**
 * The element most recently right-clicked, as a fallback for when
 * `menus.getTargetElement` is unavailable.
 * @type {Element | null}
 */
let lastContextMenuTarget = null;

document.addEventListener(
  "contextmenu",
  (event) => {
    lastContextMenuTarget =
      event.target instanceof Element ? event.target : null;
  },
  true
);

/**
 * The tightest element containing the current selection, or null when nothing
 * is selected.
 * @returns {{ element: Element | null; text: string }}
 */
function readSelection() {
  const selection = globalThis.getSelection?.();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return { element: null, text: "" };
  }
  const text = normalizeText(selection.toString());
  if (!text) {
    return { element: null, text: "" };
  }
  const container = selection.getRangeAt(0).commonAncestorContainer;
  const element =
    container.nodeType === Node.ELEMENT_NODE
      ? /** @type {Element} */ (container)
      : container.parentElement;
  return { element, text };
}

/**
 * @param {number | undefined} targetElementId
 * @returns {Element | null}
 */
function readContextTarget(targetElementId) {
  if (typeof targetElementId === "number") {
    try {
      const element = browser.menus?.getTargetElement?.(targetElementId);
      if (element instanceof Element) {
        return element;
      }
    } catch (error) {
      log("menus.getTargetElement failed, falling back", error);
    }
  }
  return lastContextMenuTarget;
}

/**
 * Serialize the page, and work out where the needle sits in the result.
 *
 * The marker goes on the live element, survives serialization, and is read
 * back out of the saved HTML — see src/selector.mjs for why the selector
 * cannot be computed from the live DOM. It is always removed again, from both
 * the live page and the stored HTML.
 *
 * @param {{ targetElementId?: number; useContextTarget?: boolean }} [options]
 * @returns {Promise<{ ok: true; capture: CaptureResult } | { ok: false; error: string }>}
 */
async function capturePage(options = {}) {
  const selection = readSelection();
  const targetElement = options.useContextTarget
    ? readContextTarget(options.targetElementId)
    : selection.element;

  const block = findBlockAncestor(targetElement);
  const evidence = block ? normalizeText(block.textContent) : "";

  const token = makeMarkerToken();
  const marked = targetElement || null;
  if (marked) {
    marked.setAttribute(MARKER_ATTRIBUTE, token);
  }

  try {
    const singlefile = await getSingleFile();
    const pageData = await singlefile.getPageData({
      // This can cause long hangs if there are many images that need loading.
      loadDeferredImages: false,
      // Frames are causing this code to hange for some reason. I think the SingleFile
      // web extension does some extra work to inject frame handlers.
      // See: https://github.com/gildas-lormeau/SingleFile/blob/f3fb2685821d96b116c30c43f65945291e2a6e0b/manifest.json#L14-L55
      removeFrames: true,
    });

    const rawHtml = pageData.content;
    const target = marked ? findTargetInHtml(rawHtml, token) : null;
    const html = marked ? stripMarker(rawHtml, token) : rawHtml;

    if (marked && !target) {
      log("Target element did not survive capture; recording no selector");
    }

    return {
      ok: true,
      capture: {
        html,
        title: document.title || location.href,
        url: location.href,
        selection: options.useContextTarget
          ? selection.text || textForContextTarget(marked)
          : selection.text,
        evidence,
        target,
      },
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error("Capture page failed", error);
    return { ok: false, error: errorMessage };
  } finally {
    marked?.removeAttribute(MARKER_ATTRIBUTE);
  }
}

/**
 * A right-click on an image or a form field has no selected text to offer as
 * the answer, but the element itself often describes it.
 * @param {Element | null} element
 * @returns {string}
 */
function textForContextTarget(element) {
  if (!element) {
    return "";
  }
  if (element instanceof HTMLImageElement) {
    return normalizeText(element.alt);
  }
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement
  ) {
    return normalizeText(element.value);
  }
  if (element instanceof HTMLSelectElement) {
    return normalizeText(element.selectedOptions?.[0]?.textContent);
  }
  return "";
}

/**
 * Read where the needle is without re-serializing the page, for when the
 * haystack is already stored and must not be replaced underneath the
 * questions already written against it.
 *
 * The selector here comes from the live DOM, so it is only a candidate — the
 * background script verifies it against the stored HTML before recording it.
 * @param {{ targetElementId?: number; useContextTarget?: boolean }} options
 */
function readSelectionOnly(options) {
  const selection = readSelection();
  const targetElement = options.useContextTarget
    ? readContextTarget(options.targetElementId)
    : selection.element;
  const block = findBlockAncestor(targetElement);
  return {
    ok: true,
    selection: options.useContextTarget
      ? selection.text || textForContextTarget(targetElement)
      : selection.text,
    evidence: block ? normalizeText(block.textContent) : "",
    target: targetElement ? describeTarget(targetElement) : null,
  };
}

log("Content script loaded");

/**
 * @param {any} message
 */
browser.runtime.onMessage.addListener((message) => {
  switch (message?.type) {
    case "capture-page":
      return capturePage(message);
    case "read-selection":
      return Promise.resolve(readSelectionOnly(message));
    default:
      return undefined;
  }
});
