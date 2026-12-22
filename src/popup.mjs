// @ts-check
/**
 * @import {DatasetRecord, PageRecord, PendingCapture} from "./@types"
 */
import {
  clearDraft,
  clearPendingCapture,
  getActiveDatasetId,
  getDraft,
  getPendingCapture,
  saveDraft,
  setActiveDatasetId,
  watchPendingCapture,
} from "./storage.mjs";
import {
  addDataset,
  addQuestion,
  findPageByUrl,
  listDatasets,
  listQuestionsForPage,
} from "./dataset-db.mjs";
import { INFO_TYPES } from "./info-types.mjs";

/**
 * @param {any} message
 * @param {...any} rest
 */
export function log(message, ...rest) {
  console.log("[needle]", message, ...rest);
}

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new (...args: any[]) => T} ctor
 * @returns {T}
 */
function getElement(id, ctor) {
  const el = document.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Expected ${id} to be a ${ctor.name}`);
  }
  return el;
}

const datasetSelect = getElement("dataset-select", HTMLSelectElement);
const newDatasetBtn = getElement("new-dataset", HTMLButtonElement);
const datasetForm = getElement("dataset-form", HTMLDivElement);
const datasetNameInput = getElement("dataset-name", HTMLInputElement);
const saveDatasetBtn = getElement("save-dataset", HTMLButtonElement);
const uncapturedEl = getElement("uncaptured", HTMLDivElement);
const pageCard = getElement("page-card", HTMLDivElement);
const pageTitleEl = getElement("page-title", HTMLParagraphElement);
const pageUrlEl = getElement("page-url", HTMLParagraphElement);
const pageNoteEl = getElement("page-note", HTMLParagraphElement);
const captureBtn = getElement("capture", HTMLButtonElement);
const needleForm = getElement("needle-form", HTMLDivElement);
const questionEl = getElement("question", HTMLTextAreaElement);
const answersEl = getElement("answers", HTMLDivElement);
const addAnswerBtn = getElement("add-answer", HTMLButtonElement);
const isYesNoEl = getElement("is-yes-no", HTMLInputElement);
const evidenceEl = getElement("evidence", HTMLTextAreaElement);
const infoTypeEl = getElement("info-type", HTMLSelectElement);
const saveNeedleBtn = getElement("save-needle", HTMLButtonElement);
const statusEl = getElement("status", HTMLParagraphElement);
const openOptionsBtn = getElement("open-options", HTMLButtonElement);

/** @type {DatasetRecord[]} */
let datasets = [];
/** @type {PendingCapture | undefined} */
let pending = undefined;
/** @type {PageRecord | undefined} */
let page = undefined;

function renderInfoTypes() {
  infoTypeEl.innerHTML = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "—";
  infoTypeEl.appendChild(none);
  for (const [key, description] of Object.entries(INFO_TYPES)) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = key.replace(/_/g, " ");
    option.title = description;
    infoTypeEl.appendChild(option);
  }
}

function renderDatasets() {
  datasetSelect.innerHTML = "";
  datasets.forEach((dataset) => {
    const option = document.createElement("option");
    option.value = dataset.id;
    option.textContent = dataset.name;
    datasetSelect.appendChild(option);
  });
}

/**
 * @param {string[]} answers
 */
function renderAnswers(answers) {
  answersEl.innerHTML = "";
  const values = answers.length ? answers : [""];
  values.forEach((value, index) => {
    const row = document.createElement("div");
    row.className = "row answer-row";

    const input = document.createElement("input");
    input.type = "text";
    input.id = `answer-${index}`;
    input.value = value;
    input.placeholder = index === 0 ? "The answer" : "Another accepted wording";
    input.addEventListener("input", persistDraft);
    row.appendChild(input);

    if (values.length > 1) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.title = "Remove this answer";
      remove.addEventListener("click", () => {
        const next = readAnswers();
        next.splice(index, 1);
        renderAnswers(next);
        persistDraft();
      });
      row.appendChild(remove);
    }

    answersEl.appendChild(row);
  });
}

/**
 * @returns {string[]}
 */
function readAnswers() {
  return Array.from(answersEl.querySelectorAll("input")).map(
    (input) => input.value
  );
}

/**
 * @param {string} message
 * @param {boolean} [isError]
 */
function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

function persistDraft() {
  if (!page) {
    return;
  }
  void saveDraft(page.id, {
    question: questionEl.value,
    answers: readAnswers(),
    isYesNo: isYesNoEl.checked,
    evidence: evidenceEl.value,
    infoType: infoTypeEl.value,
  });
}

function clearForm() {
  questionEl.value = "";
  renderAnswers([""]);
  isYesNoEl.checked = false;
  evidenceEl.value = "";
  infoTypeEl.value = "";
  void clearDraft();
}

/**
 * Show the form for a captured page, preferring a half-written draft over the
 * values the capture suggested.
 * @param {PageRecord} target
 */
async function showPage(target) {
  page = target;
  pageTitleEl.textContent = target.title;
  pageUrlEl.textContent = target.url;
  pageCard.classList.remove("hidden");
  needleForm.classList.remove("hidden");
  uncapturedEl.classList.add("hidden");
  captureBtn.classList.add("hidden");

  const questions = await listQuestionsForPage(target.id);
  const notes = [];
  if (questions.length) {
    notes.push(`${questions.length} needle${questions.length === 1 ? "" : "s"} on this page`);
  }
  if (pending?.reusedSnapshot) {
    notes.push("reusing the stored snapshot");
  }
  pageNoteEl.textContent = notes.join(" · ");
  pageNoteEl.classList.toggle("hidden", notes.length === 0);

  const draft = await getDraft(target.id);
  if (draft) {
    questionEl.value = draft.question || "";
    renderAnswers(draft.answers?.length ? draft.answers : [""]);
    isYesNoEl.checked = Boolean(draft.isYesNo);
    evidenceEl.value = draft.evidence || "";
    infoTypeEl.value = draft.infoType || "";
    setStatus("Restored your unsaved draft.");
    return;
  }

  questionEl.value = "";
  renderAnswers([pending?.selection || ""]);
  isYesNoEl.checked = false;
  evidenceEl.value = pending?.evidence || "";
  infoTypeEl.value = "";
  setStatus("");
  questionEl.focus();
}

function showUncaptured() {
  page = undefined;
  pageCard.classList.add("hidden");
  needleForm.classList.add("hidden");
  uncapturedEl.classList.remove("hidden");
  captureBtn.classList.remove("hidden");
  setStatus("");
}

/**
 * Work out what the popup should be showing: the page the shortcut just
 * captured, the page the current tab is already stored as, or an offer to
 * capture it.
 */
async function refresh() {
  const datasetId = datasetSelect.value;
  pending = await getPendingCapture();

  if (pending && pending.datasetId === datasetId) {
    const captured = await findPageByUrl(datasetId, pending.url);
    if (captured) {
      await showPage(captured);
      return;
    }
  }

  pending = undefined;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.url) {
    const existing = await findPageByUrl(datasetId, tab.url);
    if (existing) {
      await showPage(existing);
      return;
    }
  }
  showUncaptured();
}

async function handleCapture() {
  captureBtn.disabled = true;
  captureBtn.textContent = "Capturing…";
  try {
    const result = await browser.runtime.sendMessage({ type: "capture-active-tab" });
    if (!result?.ok) {
      setStatus(result?.error || "Capture failed", true);
      showUncaptured();
      return;
    }
    await refresh();
  } catch (error) {
    log("Capture failed", error);
    setStatus("Capture failed", true);
  } finally {
    captureBtn.disabled = false;
    captureBtn.textContent = "Capture page (F2)";
  }
}

async function handleSaveNeedle() {
  if (!page) {
    return;
  }
  const question = questionEl.value.trim();
  const answers = readAnswers()
    .map((answer) => answer.trim())
    .filter(Boolean);

  if (!question) {
    setStatus("Write a question first.", true);
    questionEl.focus();
    return;
  }
  if (!answers.length) {
    setStatus("Add at least one answer, or the row cannot be judged.", true);
    return;
  }

  saveNeedleBtn.disabled = true;
  try {
    await addQuestion(page.datasetId, page.id, {
      question,
      shortAnswers: isYesNoEl.checked ? [] : answers,
      yesNoAnswers: isYesNoEl.checked ? answers : [],
      evidence: evidenceEl.value.trim(),
      infoType: infoTypeEl.value,
      target: pending?.target || null,
    });
    await browser.runtime.sendMessage({ type: "refresh-badge" });
    clearForm();
    // The capture seeded this needle and must not seed the next one: its
    // selection is already the answer above, and its target points at where
    // that answer was.
    pending = undefined;
    await clearPendingCapture();
    await showPage(page);
    setStatus("Needle saved.");
  } catch (error) {
    log("Failed to save needle", error);
    setStatus("Could not save that needle.", true);
  } finally {
    saveNeedleBtn.disabled = false;
  }
}

async function handleNewDataset() {
  const name = datasetNameInput.value.trim();
  if (!name) {
    datasetNameInput.focus();
    return;
  }
  const dataset = await addDataset(name);
  datasets = await listDatasets();
  renderDatasets();
  datasetSelect.value = dataset.id;
  await setActiveDatasetId(dataset.id);
  await clearPendingCapture();
  datasetNameInput.value = "";
  datasetForm.classList.add("hidden");
  await refresh();
}

addAnswerBtn.addEventListener("click", () => {
  renderAnswers([...readAnswers(), ""]);
  const inputs = answersEl.querySelectorAll("input");
  inputs[inputs.length - 1]?.focus();
});

newDatasetBtn.addEventListener("click", () => {
  const isHidden = datasetForm.classList.toggle("hidden");
  if (!isHidden) {
    datasetNameInput.focus();
  }
});

saveDatasetBtn.addEventListener("click", () => void handleNewDataset());
datasetNameInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    void handleNewDataset();
  }
});

datasetSelect.addEventListener("change", async () => {
  await setActiveDatasetId(datasetSelect.value);
  await refresh();
});

captureBtn.addEventListener("click", () => void handleCapture());
saveNeedleBtn.addEventListener("click", () => void handleSaveNeedle());

questionEl.addEventListener("input", persistDraft);
evidenceEl.addEventListener("input", persistDraft);
infoTypeEl.addEventListener("change", persistDraft);
isYesNoEl.addEventListener("change", persistDraft);

// Ctrl/Cmd+Enter saves without reaching for the mouse.
needleForm.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    void handleSaveNeedle();
  }
});

openOptionsBtn.addEventListener("click", () => {
  void browser.runtime.openOptionsPage();
});

watchPendingCapture(() => void refresh());

void (async () => {
  renderInfoTypes();
  datasets = await listDatasets();
  if (!datasets.length) {
    datasets = [await addDataset("My Dataset")];
  }
  renderDatasets();

  const activeId = await getActiveDatasetId();
  const active = datasets.find((dataset) => dataset.id === activeId) || datasets[0];
  datasetSelect.value = active.id;
  await setActiveDatasetId(active.id);

  await refresh();
})().catch((error) => log("Failed to open the popup", error));
