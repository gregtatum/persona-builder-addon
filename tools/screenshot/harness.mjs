/* Browser-side. The staged pages load this instead of their own module, after
 * bootstrap.js has put the load gate and the error reporting in place. */

import { installBrowserMock } from "./mock-browser.mjs";
import { pendingCapture, seedDataset } from "../../tests/fixtures/dataset.mjs";
import { setActiveDatasetId, setPendingCapture } from "../../src/storage.mjs";

const TIMEOUT_MS = 15000;

const TARGETS = {
  popup: {
    entry: "../../src/popup.mjs",
    // The capture seeded an answer, so a rendered form has one filled in.
    rendered: () => {
      const form = document.getElementById("needle-form");
      const answer = document.querySelector("#answers input");
      return Boolean(
        form &&
          !form.classList.contains("hidden") &&
          answer instanceof HTMLInputElement &&
          answer.value
      );
    },
  },
  dataset: {
    entry: "../../src/options.mjs",
    rendered: () => {
      const name = document.getElementById("dataset-name-input");
      return Boolean(
        document.querySelector("#page-list li") &&
          name instanceof HTMLInputElement &&
          name.value &&
          name.value !== "Loading…"
      );
    },
  },
};

/** @param {() => boolean} predicate */
async function waitFor(predicate) {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (predicate()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

const name = new URLSearchParams(location.search).get("shot");
const target = TARGETS[name];

if (!target) {
  window.__shot.fail(`Unknown screenshot target: ${name}`);
} else {
  const seeded = await seedDataset();
  installBrowserMock({ url: seeded.pages[0].url, title: seeded.pages[0].title });
  await setActiveDatasetId(seeded.dataset.id);
  if (name === "popup") {
    await setPendingCapture(pendingCapture(seeded));
  }

  await import(target.entry);

  if (await waitFor(target.rendered)) {
    // Two frames: the first schedules the paint, the second lands after it.
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    );
    window.__shot.ready();
  } else {
    window.__shot.fail(`Timed out waiting for the ${name} page to render.`);
  }
}
