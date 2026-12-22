// @ts-check
/**
 * @import {CaptureResult, DatasetRecord, PageRecord} from "./@types"
 */
import {
  getActiveDatasetId,
  setActiveDatasetId,
  setPendingCapture,
  watchActiveDataset,
} from "./storage.mjs";
import {
  addDataset,
  addPage,
  countQuestions,
  findPageByUrl,
  getPageSnapshot,
  listDatasets,
  putPageSnapshot,
  recapturePage,
} from "./dataset-db.mjs";
import { verifyTarget } from "./selector.mjs";

/**
 * @param {any} message
 * @param {...any} rest
 */
export function log(message, ...rest) {
  console.log("[needle]", message, ...rest);
}

const BADGE_COLOR = "#2563eb";

/** @type {string | undefined} */
let activeDatasetId = undefined;

async function initActiveDataset() {
  activeDatasetId = await getActiveDatasetId();
  log("Active dataset initialized", activeDatasetId);
  if (activeDatasetId) {
    void updateBadge(activeDatasetId);
  }
  watchActiveDataset((id) => {
    activeDatasetId = id;
    log("Active dataset changed", activeDatasetId);
    if (activeDatasetId) {
      void updateBadge(activeDatasetId);
    }
  });
}

void initActiveDataset();

browser.runtime.onInstalled.addListener(() => {
  log("Needle Haystack Builder installed");
  void createMenus();
});

browser.runtime.onStartup?.addListener(() => {
  void createMenus();
});

void createMenus();

async function createMenus() {
  try {
    await browser.menus.removeAll();
    browser.menus.create({
      id: "needle-from-selection",
      title: 'Add needle from "%s"',
      contexts: ["selection"],
    });
    browser.menus.create({
      id: "needle-from-element",
      title: "Add needle from this element",
      contexts: ["image", "video", "audio", "editable"],
    });
    browser.menus.create({
      id: "capture-page-for-needles",
      title: "Capture this page for needles",
      contexts: ["page"],
    });
  } catch (error) {
    log("Failed to create menus", error);
  }
}

browser.menus.onClicked.addListener((info, tab) => {
  if (!tab?.id) {
    return;
  }
  switch (info.menuItemId) {
    case "needle-from-selection":
      void capture(tab, { useContextTarget: false });
      break;
    case "needle-from-element":
      void capture(tab, {
        useContextTarget: true,
        targetElementId: info.targetElementId,
      });
      break;
    case "capture-page-for-needles":
      void capture(tab, { useContextTarget: false });
      break;
    default:
      break;
  }
});

browser.commands.onCommand.addListener(async (command) => {
  if (command !== "capture-needle") {
    return;
  }
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    await capture(tab, { useContextTarget: false });
  }
});

browser.runtime.onMessage.addListener((message) => {
  switch (message?.type) {
    case "capture-active-tab":
      return captureActiveTab();
    case "recapture-page":
      return handleRecapture(message.pageId);
    case "refresh-badge":
      return refreshBadge();
    default:
      return undefined;
  }
});

async function captureActiveTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    return { ok: false, error: "No active tab" };
  }
  return capture(tab, { useContextTarget: false, openPopup: false });
}

/**
 * Datasets are created lazily so that a fresh install can capture immediately.
 * @returns {Promise<string>}
 */
async function ensureActiveDataset() {
  const existingId = await getActiveDatasetId();
  const datasets = await listDatasets();
  if (existingId && datasets.some((dataset) => dataset.id === existingId)) {
    return existingId;
  }
  /** @type {DatasetRecord} */
  const dataset = datasets[0] || (await addDataset("My Dataset"));
  await setActiveDatasetId(dataset.id);
  activeDatasetId = dataset.id;
  return dataset.id;
}

/**
 * Capture a page into the active dataset and queue it for a question.
 *
 * A URL already in the dataset keeps the haystack it was captured with —
 * re-serializing would change the page underneath every question already
 * written against it. Only the selection is re-read in that case, and the
 * selector it produces is checked against the stored HTML before being kept.
 *
 * @param {browser.tabs.Tab} tab
 * @param {{ useContextTarget: boolean; targetElementId?: number; openPopup?: boolean }} options
 */
async function capture(tab, options) {
  const { useContextTarget, targetElementId, openPopup = true } = options;
  if (typeof tab.id !== "number" || !tab.url) {
    log("Capture skipped: tab has no id or url");
    return { ok: false, error: "This tab cannot be captured" };
  }

  try {
    const datasetId = await ensureActiveDataset();
    const existing = await findPageByUrl(datasetId, tab.url);

    const result = existing
      ? await captureIntoExistingPage(tab.id, existing, {
          useContextTarget,
          targetElementId,
        })
      : await captureNewPage(tab.id, datasetId, {
          useContextTarget,
          targetElementId,
        });

    if (!result.ok) {
      await flashBadgeError();
      return result;
    }

    await setPendingCapture(result.pending);
    await updateBadge(datasetId);
    if (openPopup) {
      await openPopupIfPossible();
    }
    return { ok: true, pageId: result.pending.pageId };
  } catch (error) {
    log("Capture failed", error);
    await flashBadgeError();
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * @param {number} tabId
 * @param {string} datasetId
 * @param {{ useContextTarget: boolean; targetElementId?: number }} options
 */
async function captureNewPage(tabId, datasetId, options) {
  const response = await browser.tabs.sendMessage(tabId, {
    type: "capture-page",
    ...options,
  });
  if (!response?.ok) {
    log("Page capture failed", response?.error);
    return { ok: /** @type {false} */ (false), error: response?.error || "Capture failed" };
  }

  /** @type {CaptureResult} */
  const capture = response.capture;
  const capturedAt = new Date().toISOString();
  const page = await addPage({
    datasetId,
    url: capture.url,
    title: capture.title,
    capturedAt,
  });
  await putPageSnapshot({
    pageId: page.id,
    datasetId,
    url: capture.url,
    capturedAt,
    html: capture.html,
  });
  log("Captured page", { url: capture.url, target: capture.target });

  return {
    ok: /** @type {true} */ (true),
    pending: {
      datasetId,
      pageId: page.id,
      url: capture.url,
      title: capture.title,
      selection: capture.selection,
      evidence: capture.evidence,
      target: capture.target,
      capturedAt,
      reusedSnapshot: false,
    },
  };
}

/**
 * @param {number} tabId
 * @param {PageRecord} page
 * @param {{ useContextTarget: boolean; targetElementId?: number }} options
 */
async function captureIntoExistingPage(tabId, page, options) {
  const response = await browser.tabs.sendMessage(tabId, {
    type: "read-selection",
    ...options,
  });
  if (!response?.ok) {
    return {
      ok: /** @type {false} */ (false),
      error: response?.error || "Could not read the selection",
    };
  }

  const snapshot = await getPageSnapshot(page.id);
  const target = verifyTarget(snapshot?.html, response.target);
  if (response.target && !target) {
    log("Live selector does not hold in the stored snapshot; recording none");
  }

  return {
    ok: /** @type {true} */ (true),
    pending: {
      datasetId: page.datasetId,
      pageId: page.id,
      url: page.url,
      title: page.title,
      selection: response.selection || "",
      evidence: response.evidence || "",
      target,
      capturedAt: page.capturedAt,
      reusedSnapshot: true,
    },
  };
}

/**
 * Deliberately replace a page's haystack with the live page.
 * @param {string} pageId
 */
async function handleRecapture(pageId) {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (typeof tab?.id !== "number") {
    return { ok: false, error: "No active tab" };
  }
  const response = await browser.tabs.sendMessage(tab.id, {
    type: "capture-page",
    useContextTarget: false,
  });
  if (!response?.ok) {
    return { ok: false, error: response?.error || "Capture failed" };
  }
  /** @type {CaptureResult} */
  const capture = response.capture;
  await recapturePage(pageId, { html: capture.html, title: capture.title });
  log("Recaptured page", { pageId, url: capture.url });
  return { ok: true };
}

async function refreshBadge() {
  const datasetId = await getActiveDatasetId();
  if (datasetId) {
    await updateBadge(datasetId);
  }
  return { ok: true };
}

/**
 * The badge counts questions that would actually export, so it reads as
 * progress toward a usable dataset rather than as pages collected.
 * @param {string} datasetId
 */
async function updateBadge(datasetId) {
  try {
    const { complete } = await countQuestions(datasetId);
    await browser.browserAction.setBadgeBackgroundColor({ color: BADGE_COLOR });
    await browser.browserAction.setBadgeText({ text: complete ? String(complete) : "" });
  } catch (error) {
    log("Badge update failed", error);
  }
}

async function flashBadgeError() {
  try {
    await browser.browserAction.setBadgeBackgroundColor({ color: "#b91c1c" });
    await browser.browserAction.setBadgeText({ text: "!" });
    setTimeout(() => void refreshBadge(), 2000);
  } catch (_error) {
    // Best effort.
  }
}

async function openPopupIfPossible() {
  try {
    await browser.browserAction.openPopup();
  } catch (_error) {
    // Firefox refuses this outside a user gesture in some contexts. The
    // capture is already saved, so the toolbar button picks it up.
    log("Could not open the popup; capture is queued in the toolbar");
  }
}
