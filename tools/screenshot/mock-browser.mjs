/* Browser-side. Loaded by harness.mjs in the staged copy of the pages. */

/**
 * The slice of the WebExtension API the popup and the dataset page touch.
 * Anything they grow a dependency on later is absent here, so the screenshot
 * throws rather than quietly rendering a state Firefox could not produce.
 *
 * @param {{ url: string, title: string }} tab The tab the popup opens over.
 */
export function installBrowserMock(tab) {
  /** @type {Map<string, unknown>} */
  const local = new Map();
  /** @type {Set<Function>} */
  const listeners = new Set();

  const get = (keys) => {
    if (keys === null || keys === undefined) {
      return Promise.resolve(Object.fromEntries(local));
    }
    const names = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    const result = {};
    for (const name of names) {
      if (local.has(name)) {
        result[name] = local.get(name);
      } else if (!Array.isArray(keys) && typeof keys === "object") {
        result[name] = keys[name];
      }
    }
    return Promise.resolve(result);
  };

  const notify = (changes) => {
    for (const listener of listeners) {
      listener(changes, "local");
    }
  };

  globalThis.browser = {
    storage: {
      local: {
        get,
        set(items) {
          const changes = {};
          for (const [key, value] of Object.entries(items)) {
            changes[key] = { oldValue: local.get(key), newValue: value };
            local.set(key, value);
          }
          notify(changes);
          return Promise.resolve();
        },
        remove(keys) {
          const names = typeof keys === "string" ? [keys] : keys;
          const changes = {};
          for (const name of names) {
            changes[name] = { oldValue: local.get(name), newValue: undefined };
            local.delete(name);
          }
          notify(changes);
          return Promise.resolve();
        },
      },
      onChanged: {
        addListener: (listener) => listeners.add(listener),
        removeListener: (listener) => listeners.delete(listener),
      },
    },
    tabs: {
      query: () => Promise.resolve([{ id: 1, active: true, ...tab }]),
    },
    runtime: {
      // Only the badge refresh runs unprompted; capture and re-capture are
      // behind buttons nothing clicks here.
      sendMessage: () => Promise.resolve({ ok: true }),
      openOptionsPage: () => Promise.resolve(),
    },
  };
}
