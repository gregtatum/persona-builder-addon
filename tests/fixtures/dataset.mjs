// @ts-check
/**
 * @import {DatasetRecord, PageRecord, PendingCapture, QuestionInput, QuestionRecord} from "../../src/@types"
 *
 * A small hand-built dataset, seeded through the same functions the extension
 * writes with. The tests run it against `fake-indexeddb`; `task screenshot`
 * runs it against real IndexedDB in a staged copy of the pages, so a change to
 * the schema breaks both rather than letting the screenshots drift.
 *
 * It covers the states the dataset page has something to say about: a page
 * with needles, a needle that cannot be exported, and a page nobody has
 * written a question about yet.
 */
import {
  addDataset,
  addPage,
  addQuestion,
  putPageSnapshot,
} from "../../src/dataset-db.mjs";

export const DATASET_NAME = "Firefox docs";

/**
 * @param {string} title
 * @param {string} body
 * @returns {string}
 */
function snapshot(title, body) {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title><main>${body}</main>`;
}

/**
 * @typedef {object} FixturePage
 * @property {string} url
 * @property {string} title
 * @property {string} capturedAt
 * @property {string} html
 * @property {QuestionInput[]} questions
 */

/** @type {FixturePage[]} */
const PAGES = [
  {
    url: "https://firefox-source-docs.mozilla.org/performance/memory/about_memory.html",
    title: "about:memory — Firefox Source Docs",
    capturedAt: "2026-03-04T15:12:00.000Z",
    html: snapshot(
      "about:memory",
      "<p>The <b>Measure</b> button updates the report. <b>Save reports to file</b> writes it " +
        "to disk as JSON so it can be attached to a bug.</p>" +
        "<p>Reports cover every process, the parent process included.</p>"
    ),
    questions: [
      {
        question: "Which button writes the memory report to disk?",
        shortAnswers: ["Save reports to file", "Save reports"],
        yesNoAnswers: [],
        evidence:
          "Save reports to file writes it to disk as JSON so it can be attached to a bug.",
        infoType: "named_entity",
        target: {
          selector: "main p:nth-of-type(1) b:nth-of-type(2)",
          tag: "b",
          text: "Save reports to file",
        },
        createdAt: "2026-03-04T15:20:00.000Z",
        updatedAt: "2026-03-04T15:20:00.000Z",
      },
    ],
  },
  {
    url: "https://support.mozilla.org/en-US/kb/profile-manager-create-remove-switch-firefox-profiles",
    title: "Profile Manager — create, remove or switch Firefox profiles",
    capturedAt: "2026-03-05T09:40:00.000Z",
    html: snapshot(
      "Profile Manager",
      "<p>Start the Profile Manager by running <code>firefox -P</code> from the command line.</p>" +
        "<p>Close Firefox before starting the Profile Manager.</p>"
    ),
    questions: [
      {
        question: "What is typed on the command line to open the Profile Manager?",
        shortAnswers: [],
        yesNoAnswers: [],
        evidence:
          "Start the Profile Manager by running firefox -P from the command line.",
        infoType: "obscure_detail",
        createdAt: "2026-03-05T09:44:00.000Z",
        updatedAt: "2026-03-05T09:44:00.000Z",
      },
      {
        question: "Does the Profile Manager run while Firefox is open?",
        shortAnswers: [],
        yesNoAnswers: ["No"],
        evidence: "Close Firefox before starting the Profile Manager.",
        infoType: "relationship",
        createdAt: "2026-03-05T09:51:00.000Z",
        updatedAt: "2026-03-05T09:51:00.000Z",
      },
    ],
  },
  {
    url: "https://en.wikipedia.org/wiki/Wave%E2%80%93particle_duality",
    title: "Wave–particle duality - Wikipedia",
    capturedAt: "2026-03-06T11:05:00.000Z",
    html: snapshot(
      "Wave–particle duality",
      "<p>The double-slit experiment was first performed with electrons in 1927.</p>"
    ),
    questions: [],
  },
];

/**
 * @typedef {object} SeededDataset
 * @property {DatasetRecord} dataset
 * @property {PageRecord[]} pages Oldest capture first, as the dataset page lists them.
 * @property {QuestionRecord[]} questions
 */

/**
 * @returns {Promise<SeededDataset>}
 */
export async function seedDataset() {
  const dataset = await addDataset(DATASET_NAME);
  /** @type {PageRecord[]} */
  const pages = [];
  /** @type {QuestionRecord[]} */
  const questions = [];

  for (const entry of PAGES) {
    const page = await addPage({
      datasetId: dataset.id,
      url: entry.url,
      title: entry.title,
      capturedAt: entry.capturedAt,
    });
    await putPageSnapshot({
      pageId: page.id,
      datasetId: dataset.id,
      url: page.url,
      capturedAt: page.capturedAt,
      html: entry.html,
    });
    for (const question of entry.questions) {
      questions.push(await addQuestion(dataset.id, page.id, question));
    }
    pages.push(page);
  }

  return { dataset, pages, questions };
}

/**
 * The state the popup opens in after F2 on a page already in the dataset: the
 * selection is the answer, the block around it is the evidence, and the
 * question is still the human's to write.
 * @param {SeededDataset} seeded
 * @returns {PendingCapture}
 */
export function pendingCapture(seeded) {
  const page = seeded.pages[0];
  return {
    datasetId: page.datasetId,
    pageId: page.id,
    url: page.url,
    title: page.title,
    selection: "JSON",
    evidence:
      "Save reports to file writes it to disk as JSON so it can be attached to a bug.",
    target: {
      selector: "main p:nth-of-type(1)",
      tag: "p",
      text: "The Measure button updates the report.",
    },
    capturedAt: page.capturedAt,
    reusedSnapshot: true,
  };
}
