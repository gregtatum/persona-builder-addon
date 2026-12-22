// @ts-check
/**
 * @import {DatasetRecord, PageRecord, QuestionRecord} from "./@types"
 */
import {
  getActiveDatasetId,
  setActiveDatasetId,
  watchActiveDataset,
} from "./storage.mjs";
import {
  addDataset,
  addPage,
  addQuestion,
  deleteDataset,
  deletePage,
  deleteQuestion,
  getPageSnapshot,
  listDatasets,
  listPagesForDataset,
  listQuestionsForDataset,
  putPageSnapshot,
  updateDatasetName,
  updateQuestion,
} from "./dataset-db.mjs";
import {
  buildDatasetZip,
  buildExport,
  parseDatasetZip,
  slugify,
} from "./zip-dataset.mjs";
import { renderPages } from "./options-pages.mjs";

/**
 * @param {any} message
 * @param {...any} rest
 */
export function log(message, ...rest) {
  console.log("[needle]", message, ...rest);
}

const datasetNameInputEl = /** @type {HTMLInputElement | null} */ (
  document.getElementById("dataset-name-input")
);
const datasetSelectEl = /** @type {HTMLSelectElement | null} */ (
  document.getElementById("dataset-select")
);
const datasetSummaryEl = document.getElementById("dataset-summary");
const importZipBtn = /** @type {HTMLButtonElement | null} */ (
  document.getElementById("import-zip-btn")
);
const importZipInput = /** @type {HTMLInputElement | null} */ (
  document.getElementById("import-zip-input")
);
const exportZipBtn = /** @type {HTMLButtonElement | null} */ (
  document.getElementById("export-zip-btn")
);
const deleteDatasetBtn = /** @type {HTMLButtonElement | null} */ (
  document.getElementById("delete-dataset-btn")
);
const pagesTabBtn = document.getElementById("tab-pages");
const exportTabBtn = document.getElementById("tab-export");
const pagesPanel = document.getElementById("panel-pages");
const exportPanel = document.getElementById("panel-export");
const dropOverlay = document.getElementById("drop-overlay");
const notificationEl = document.getElementById("notification");
const exportJsonEl = /** @type {HTMLTextAreaElement | null} */ (
  document.getElementById("export-json")
);

const tabs = [
  { name: "pages", button: pagesTabBtn, panel: pagesPanel },
  { name: "export", button: exportTabBtn, panel: exportPanel },
];

/**
 * What the page is currently showing. Kept so an edit can refresh the summary
 * and the JSON preview without rebuilding the page list underneath the editor.
 * @type {{ dataset: DatasetRecord | undefined; pages: PageRecord[]; questions: QuestionRecord[] }}
 */
let current = { dataset: undefined, pages: [], questions: [] };

const pagesProps = {
  getSnapshot: getPageSnapshot,
  /** @param {string} pageId */
  onAddQuestion: async (pageId) => {
    const datasetId = await getActiveDatasetId();
    if (!datasetId) {
      return;
    }
    await addQuestion(datasetId, pageId);
    await render(datasetId);
  },
  /**
   * @param {string} questionId
   * @param {Partial<QuestionRecord>} updates
   * @returns {Promise<QuestionRecord>}
   */
  onUpdateQuestion: async (questionId, updates) => {
    const updated = await updateQuestion(questionId, updates);
    current.questions = current.questions.map((entry) =>
      entry.id === updated.id ? updated : entry
    );
    renderDerived();
    void browser.runtime.sendMessage({ type: "refresh-badge" });
    return updated;
  },
  /** @param {QuestionRecord} question */
  onDeleteQuestion: async (question) => {
    await deleteQuestion(question.id);
    await browser.runtime.sendMessage({ type: "refresh-badge" });
    await render(question.datasetId);
  },
  /** @param {PageRecord} page */
  onDeletePage: async (page) => {
    if (!confirm(`Delete "${page.title}" and every needle on it?`)) {
      return;
    }
    await deletePage(page.id);
    await browser.runtime.sendMessage({ type: "refresh-badge" });
    await render(page.datasetId);
    showNotification("Page deleted");
  },
  /** @param {PageRecord} page */
  onRecapturePage: async (page) => {
    if (
      !confirm(
        `Replace the stored HTML for "${page.title}" with the page open in the current tab?\n\n` +
          "Needles already written against it are kept, so check they still hold."
      )
    ) {
      return;
    }
    const result = await browser.runtime.sendMessage({
      type: "recapture-page",
      pageId: page.id,
    });
    if (result?.ok) {
      await render(page.datasetId);
      showNotification("Snapshot replaced");
    } else {
      showNotification(result?.error || "Could not re-capture that page");
    }
  },
  log,
};

async function load() {
  await renderDatasetOptions();
  await render(await getActiveDatasetId());

  datasetSelectEl?.addEventListener("change", async () => {
    const selectedId = datasetSelectEl.value;
    await setActiveDatasetId(selectedId);
    await render(selectedId);
  });

  if (importZipBtn && importZipInput) {
    importZipBtn.addEventListener("click", () => {
      importZipInput.value = "";
      importZipInput.click();
    });
    importZipInput.addEventListener("change", () => {
      const file = importZipInput.files?.[0];
      if (file) {
        void importDatasetZip(file);
      }
    });
  }

  exportZipBtn?.addEventListener("click", () => void handleExport());
  deleteDatasetBtn?.addEventListener("click", () => void handleDeleteDataset());
  pagesTabBtn?.addEventListener("click", () => setActiveTab("pages"));
  exportTabBtn?.addEventListener("click", () => setActiveTab("export"));

  if (datasetNameInputEl) {
    datasetNameInputEl.addEventListener("change", () => void handleRename());
    datasetNameInputEl.addEventListener("blur", () => void handleRename());
  }

  setupDropImport();
  setActiveTab("pages");

  watchActiveDataset(async (id) => {
    if (id && datasetSelectEl) {
      datasetSelectEl.value = id;
    }
    await render(id);
  });

  const refresh = async () => render(await getActiveDatasetId());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void refresh();
    }
  });
  window.addEventListener("focus", () => void refresh());
}

async function renderDatasetOptions() {
  if (!datasetSelectEl) {
    return;
  }
  const datasets = await listDatasets();
  datasetSelectEl.innerHTML = "";
  datasets.forEach((dataset) => {
    const option = document.createElement("option");
    option.value = dataset.id;
    option.textContent = dataset.name;
    datasetSelectEl.appendChild(option);
  });
}

/**
 * @param {string | undefined} datasetId
 */
async function render(datasetId) {
  if (!datasetId) {
    current = { dataset: undefined, pages: [], questions: [] };
    renderDatasetName("", { disabled: true, placeholder: "No dataset" });
    renderPages([], new Map(), pagesProps);
    renderSummary(undefined);
    renderExportJson(undefined, [], [], undefined);
    return;
  }

  const datasets = await listDatasets();
  const dataset = datasets.find((entry) => entry.id === datasetId);
  renderDatasetName(dataset ? dataset.name : "Unknown dataset", {
    disabled: !dataset,
    placeholder: "Dataset name",
  });

  const pages = await listPagesForDataset(datasetId);
  const questions = await listQuestionsForDataset(datasetId);

  /** @type {Map<string, QuestionRecord[]>} */
  const byPage = new Map();
  for (const question of questions) {
    const list = byPage.get(question.pageId) || [];
    list.push(question);
    byPage.set(question.pageId, list);
  }

  current = { dataset, pages, questions };
  renderPages(pages, byPage, pagesProps);
  renderExportJson(dataset, pages, questions, datasetId);
  renderSummary(dataset ? { dataset, pages, questions } : undefined);

  if (exportZipBtn) {
    exportZipBtn.disabled = !pages.length;
  }
  if (deleteDatasetBtn) {
    deleteDatasetBtn.disabled = !dataset;
  }
  if (datasetSelectEl) {
    datasetSelectEl.value = datasetId;
  }
}

/** Refresh only the parts derived from the needles, leaving the list alone. */
function renderDerived() {
  const { dataset, pages, questions } = current;
  if (!dataset) {
    return;
  }
  renderExportJson(dataset, pages, questions, dataset.id);
  renderSummary({ dataset, pages, questions });
}

/**
 * @param {{ dataset: DatasetRecord; pages: PageRecord[]; questions: QuestionRecord[] } | undefined} data
 */
function renderSummary(data) {
  if (!datasetSummaryEl) {
    return;
  }
  if (!data) {
    datasetSummaryEl.textContent = "";
    return;
  }
  const { rows, files, skippedQuestions, skippedPages } = buildExport(
    data.dataset,
    data.pages,
    data.questions
  );
  const parts = [
    `${rows.length} row${rows.length === 1 ? "" : "s"}`,
    `${files.length} page${files.length === 1 ? "" : "s"}`,
  ];
  if (skippedQuestions) {
    parts.push(`${skippedQuestions} needle${skippedQuestions === 1 ? "" : "s"} not ready`);
  }
  if (skippedPages) {
    parts.push(`${skippedPages} page${skippedPages === 1 ? "" : "s"} with no needles`);
  }
  datasetSummaryEl.textContent = `Exports as ${parts.join(" · ")}`;
}

/**
 * @param {string} name
 * @param {{ disabled?: boolean; placeholder?: string }} [options]
 */
function renderDatasetName(name, options = {}) {
  if (!datasetNameInputEl) {
    return;
  }
  const { disabled = false, placeholder = "" } = options;
  datasetNameInputEl.disabled = disabled;
  datasetNameInputEl.placeholder = placeholder;
  datasetNameInputEl.value = name;
}

/**
 * @param {"pages" | "export"} tab
 */
function setActiveTab(tab) {
  tabs.forEach(({ name, button, panel }) => {
    if (!button || !panel) {
      return;
    }
    const isActive = name === tab;
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-selected", String(isActive));
    panel.classList.toggle("active", isActive);
  });
}

/**
 * @param {DatasetRecord | undefined} dataset
 * @param {PageRecord[]} pages
 * @param {QuestionRecord[]} questions
 * @param {string | undefined} datasetId
 */
function renderExportJson(dataset, pages, questions, datasetId) {
  if (!exportJsonEl) {
    return;
  }
  if (!datasetId) {
    exportJsonEl.value = "Select a dataset to preview its JSON.";
    return;
  }
  const target =
    dataset || { id: datasetId, name: datasetId, createdAt: new Date().toISOString() };
  exportJsonEl.value = JSON.stringify(
    buildExport(target, pages, questions).rows,
    null,
    2
  );
  exportJsonEl.scrollTop = 0;
}

async function handleRename() {
  if (!datasetNameInputEl) {
    return;
  }
  try {
    const datasetId = await getActiveDatasetId();
    if (!datasetId) {
      return;
    }
    const newName = datasetNameInputEl.value.trim();
    const datasets = await listDatasets();
    const current = datasets.find((dataset) => dataset.id === datasetId);
    if (!current) {
      return;
    }
    if (!newName) {
      renderDatasetName(current.name, { placeholder: "Dataset name" });
      return;
    }
    if (current.name === newName) {
      return;
    }
    await updateDatasetName(datasetId, newName);
    await renderDatasetOptions();
    await render(datasetId);
    showNotification(`Renamed to ${newName}`);
  } catch (error) {
    log("Failed to rename dataset", error);
  }
}

async function handleDeleteDataset() {
  try {
    const datasetId = await getActiveDatasetId();
    if (!datasetId) {
      return;
    }
    const datasets = await listDatasets();
    const dataset = datasets.find((entry) => entry.id === datasetId);
    const name = dataset?.name || "this dataset";
    if (!confirm(`Delete ${name} and everything captured in it?`)) {
      return;
    }
    await deleteDataset(datasetId);
    const remaining = await listDatasets();
    await renderDatasetOptions();
    const nextId = remaining[0]?.id;
    await setActiveDatasetId(nextId || "");
    await render(nextId);
    await browser.runtime.sendMessage({ type: "refresh-badge" });
    showNotification(`Deleted ${name}`);
  } catch (error) {
    log("Failed to delete dataset", error);
  }
}

async function handleExport() {
  if (!exportZipBtn) {
    return;
  }
  const originalLabel = exportZipBtn.textContent;
  exportZipBtn.disabled = true;
  exportZipBtn.textContent = "Preparing…";
  try {
    const datasetId = await getActiveDatasetId();
    if (!datasetId) {
      throw new Error("No dataset to export");
    }
    const datasets = await listDatasets();
    const dataset = datasets.find((entry) => entry.id === datasetId);
    if (!dataset) {
      throw new Error("Dataset not found");
    }

    const pages = await listPagesForDataset(datasetId);
    const questions = await listQuestionsForDataset(datasetId);
    const { blob, rowCount, pageCount, skippedQuestions, skippedPages } =
      await buildDatasetZip(dataset, pages, questions, async (pageId) => {
        const snapshot = await getPageSnapshot(pageId).catch((error) => {
          log("Skipping snapshot due to error", pageId, error);
          return undefined;
        });
        return snapshot?.html;
      });

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `needle-haystack-${slugify(dataset.name) || "dataset"}.zip`;
    anchor.click();
    URL.revokeObjectURL(url);

    const skipped = [];
    if (skippedQuestions) {
      skipped.push(`${skippedQuestions} incomplete needle${skippedQuestions === 1 ? "" : "s"}`);
    }
    if (skippedPages) {
      skipped.push(`${skippedPages} page${skippedPages === 1 ? "" : "s"} with no needles`);
    }
    showNotification(
      `Wrote ${rowCount} row${rowCount === 1 ? "" : "s"} across ${pageCount} page${pageCount === 1 ? "" : "s"}` +
        (skipped.length ? `, skipped ${skipped.join(" and ")}` : "")
    );
  } catch (error) {
    log("Failed to export dataset", error);
    showNotification("Export failed");
  } finally {
    exportZipBtn.textContent = originalLabel || "Export";
    exportZipBtn.disabled = false;
  }
}

function setupDropImport() {
  if (!dropOverlay) {
    return;
  }
  dropOverlay.style.display = "none";

  window.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (!event.dataTransfer?.types.includes("Files")) {
      return;
    }
    dropOverlay.style.display = "grid";
  });
  window.addEventListener("dragleave", () => {
    dropOverlay.style.display = "none";
  });
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    dropOverlay.style.display = "none";
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void importDatasetZip(file);
    }
  });
}

/**
 * @param {File} file
 */
async function importDatasetZip(file) {
  try {
    showNotification(`Reading ${file.name}…`);
    const { name, pages } = await parseDatasetZip(file);
    const datasets = await listDatasets();
    const datasetName = ensureUniqueName(name || "Imported dataset", datasets);
    const dataset = await addDataset(datasetName);
    await renderDatasetOptions();

    let questionCount = 0;
    for (const item of pages) {
      const capturedAt = new Date().toISOString();
      const page = await addPage({
        datasetId: dataset.id,
        url: item.url,
        title: item.title,
        capturedAt,
      });
      if (item.html) {
        await putPageSnapshot({
          pageId: page.id,
          datasetId: dataset.id,
          url: page.url,
          capturedAt,
          html: item.html,
        });
      }
      for (const question of item.questions) {
        await addQuestion(dataset.id, page.id, question);
        questionCount += 1;
      }
    }

    await setActiveDatasetId(dataset.id);
    await render(dataset.id);
    await browser.runtime.sendMessage({ type: "refresh-badge" });
    showNotification(
      `Imported "${datasetName}" — ${pages.length} page${pages.length === 1 ? "" : "s"}, ${questionCount} needle${questionCount === 1 ? "" : "s"}`
    );
  } catch (error) {
    log("Failed to import dataset zip", error);
    showNotification("Could not read that zip");
  }
}

/**
 * @param {string} desiredName
 * @param {DatasetRecord[]} datasets
 * @returns {string}
 */
function ensureUniqueName(desiredName, datasets) {
  const names = new Set(datasets.map((dataset) => dataset.name));
  if (!names.has(desiredName)) {
    return desiredName;
  }
  let counter = 2;
  while (names.has(`${desiredName} (${counter})`)) {
    counter += 1;
  }
  return `${desiredName} (${counter})`;
}

/**
 * @param {string} message
 */
function showNotification(message) {
  if (!notificationEl) {
    return;
  }
  notificationEl.textContent = message;
  notificationEl.classList.add("show");
  setTimeout(() => notificationEl?.classList.remove("show"), 3200);
}

void load().catch((error) => log("Failed to load the dataset view", error));
