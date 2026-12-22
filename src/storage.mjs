// @ts-check
/**
 * @import {PendingCapture} from "./@types"
 *
 * Small pieces of state that live in extension storage rather than IndexedDB,
 * because the popup, the options page and the background script all need to
 * see the same value and be told when it changes.
 */

const ACTIVE_DATASET_KEY = "needleHaystack:activeDatasetId";
const PENDING_CAPTURE_KEY = "needleHaystack:pendingCapture";
const DRAFT_KEY = "needleHaystack:draft";

/**
 * Read the currently active dataset id.
 * @returns {Promise<string | undefined>}
 */
export async function getActiveDatasetId() {
  try {
    const stored = await browser.storage.local.get(ACTIVE_DATASET_KEY);
    const id = stored[ACTIVE_DATASET_KEY];
    return typeof id === "string" && id ? id : undefined;
  } catch (_error) {
    return undefined;
  }
}

/**
 * @param {string} id
 */
export async function setActiveDatasetId(id) {
  try {
    await browser.storage.local.set({ [ACTIVE_DATASET_KEY]: id });
  } catch (_error) {
    // Best effort; ignore storage errors (e.g., quota).
  }
}

/**
 * Subscribe to active dataset changes.
 * @param {(id: string | undefined) => void} listener
 * @returns {() => void} unsubscribe
 */
export function watchActiveDataset(listener) {
  /**
   * @param {{ [key: string]: browser.storage.StorageChange }} changes
   * @param {string} area
   */
  const handler = (changes, area) => {
    if (area !== "local") {
      return;
    }
    const change = changes[ACTIVE_DATASET_KEY];
    if (!change) {
      return;
    }
    listener(typeof change.newValue === "string" ? change.newValue : undefined);
  };

  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}

/**
 * The page captured by the most recent keyboard shortcut or context menu
 * click, waiting for a question to be written against it. The capture itself
 * is already saved; this only says which one the popup should open on.
 * @param {PendingCapture} capture
 */
export async function setPendingCapture(capture) {
  try {
    await browser.storage.local.set({ [PENDING_CAPTURE_KEY]: capture });
  } catch (_error) {
    // Best effort; the popup falls back to the active tab.
  }
}

/**
 * @returns {Promise<PendingCapture | undefined>}
 */
export async function getPendingCapture() {
  try {
    const stored = await browser.storage.local.get(PENDING_CAPTURE_KEY);
    return /** @type {PendingCapture | undefined} */ (stored[PENDING_CAPTURE_KEY]);
  } catch (_error) {
    return undefined;
  }
}

export async function clearPendingCapture() {
  try {
    await browser.storage.local.remove(PENDING_CAPTURE_KEY);
  } catch (_error) {
    // Best effort.
  }
}

/**
 * Subscribe to pending capture changes, so a popup left open while you press
 * the shortcut again refreshes onto the new page.
 * @param {(capture: PendingCapture | undefined) => void} listener
 * @returns {() => void} unsubscribe
 */
export function watchPendingCapture(listener) {
  /**
   * @param {{ [key: string]: browser.storage.StorageChange }} changes
   * @param {string} area
   */
  const handler = (changes, area) => {
    if (area !== "local" || !changes[PENDING_CAPTURE_KEY]) {
      return;
    }
    listener(
      /** @type {PendingCapture | undefined} */ (changes[PENDING_CAPTURE_KEY].newValue)
    );
  };

  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}

/**
 * Half-written popup input, keyed by page.
 *
 * The popup closes whenever focus leaves it, which is easy to do by accident
 * partway through typing a question. Keeping the draft means that costs you
 * nothing.
 * @param {string} pageId
 * @param {Record<string, unknown>} draft
 */
export async function saveDraft(pageId, draft) {
  try {
    await browser.storage.local.set({ [DRAFT_KEY]: { pageId, draft } });
  } catch (_error) {
    // Best effort.
  }
}

/**
 * @param {string} pageId
 * @returns {Promise<Record<string, any> | undefined>}
 */
export async function getDraft(pageId) {
  try {
    const stored = await browser.storage.local.get(DRAFT_KEY);
    const entry = stored[DRAFT_KEY];
    return entry && entry.pageId === pageId ? entry.draft : undefined;
  } catch (_error) {
    return undefined;
  }
}

export async function clearDraft() {
  try {
    await browser.storage.local.remove(DRAFT_KEY);
  } catch (_error) {
    // Best effort.
  }
}
