import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import {
  getPageSnapshot,
  listPagesForDataset,
  listQuestionsForDataset,
} from "../src/dataset-db.mjs";
import { buildExport } from "../src/zip-dataset.mjs";
import { pendingCapture, seedDataset } from "./fixtures/dataset.mjs";

globalThis.indexedDB = indexedDB;
globalThis.IDBKeyRange = IDBKeyRange;

/** @param {string} html */
function text(html) {
  return html.replace(/<[^>]*>/g, "");
}

describe("the dataset fixture", () => {
  it("covers the states the dataset page renders differently", async () => {
    const seeded = await seedDataset();
    const pages = await listPagesForDataset(seeded.dataset.id);
    const questions = await listQuestionsForDataset(seeded.dataset.id);

    expect(pages).toHaveLength(3);
    expect(questions).toHaveLength(3);
    expect(questions.filter((q) => q.yesNoAnswers.length)).toHaveLength(1);
    expect(questions.filter((q) => q.target)).toHaveLength(1);

    const { rows, files, skippedQuestions, skippedPages } = buildExport(
      seeded.dataset,
      pages,
      questions
    );
    expect(rows).toHaveLength(2);
    expect(files).toHaveLength(2);
    // One needle with no answer, and one page nobody has asked anything about.
    expect(skippedQuestions).toBe(1);
    expect(skippedPages).toBe(1);
  });

  it("quotes evidence that is actually in the haystack", async () => {
    const seeded = await seedDataset();
    /** @type {Map<string, string>} */
    const html = new Map();
    for (const page of seeded.pages) {
      const snapshot = await getPageSnapshot(page.id);
      html.set(page.id, text(snapshot?.html || ""));
    }

    for (const question of seeded.questions) {
      expect(html.get(question.pageId)).toContain(question.evidence);
    }

    const pending = pendingCapture(seeded);
    expect(html.get(pending.pageId)).toContain(pending.evidence);
    expect(html.get(pending.pageId)).toContain(pending.selection);
  });
});
