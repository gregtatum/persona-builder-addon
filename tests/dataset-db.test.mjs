import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import * as db from "../src/dataset-db.mjs";

globalThis.indexedDB = indexedDB;
globalThis.IDBKeyRange = IDBKeyRange;

/**
 * @param {string} name
 * @returns {Promise<import("../src/@types").DatasetRecord>}
 */
async function freshDataset(name = "Test dataset") {
  return db.addDataset(name);
}

/**
 * Unwrap a lookup the test requires to have found something.
 * @template T
 * @param {T | undefined} value
 * @returns {T}
 */
function required(value) {
  if (value === undefined) {
    throw new Error("Expected a record to exist");
  }
  return value;
}

/**
 * @param {string} datasetId
 * @param {string} url
 */
function pageInput(datasetId, url) {
  return {
    datasetId,
    url,
    title: `Title for ${url}`,
    capturedAt: new Date().toISOString(),
  };
}

describe("datasets", () => {
  it("creates and lists datasets oldest first", async () => {
    const first = await db.addDataset("Alpha");
    await new Promise((resolve) => setTimeout(resolve, 2));
    const second = await db.addDataset("Beta");

    const datasets = await db.listDatasets();
    const ids = datasets.map((dataset) => dataset.id);

    expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));
  });

  it("renames a dataset", async () => {
    const dataset = await freshDataset("Before");

    await db.updateDatasetName(dataset.id, "After");

    expect(required(await db.getDataset(dataset.id)).name).toBe("After");
  });

  it("rejects renaming a dataset that does not exist", async () => {
    await expect(db.updateDatasetName("nope", "x")).rejects.toThrow(
      "Dataset nope not found"
    );
  });
});

describe("pages", () => {
  it("stores a page and its snapshot separately", async () => {
    const dataset = await freshDataset();
    const page = await db.addPage(pageInput(dataset.id, "https://a.example/1"));

    await db.putPageSnapshot({
      pageId: page.id,
      datasetId: dataset.id,
      url: page.url,
      capturedAt: page.capturedAt,
      html: "<html>hay</html>",
    });

    expect(required(await db.getPageSnapshot(page.id)).html).toBe("<html>hay</html>");
    expect(await db.listPagesForDataset(dataset.id)).toHaveLength(1);
  });

  it("reuses the existing page when the same url is captured again", async () => {
    const dataset = await freshDataset();
    const url = "https://a.example/same";
    const first = await db.addPage(pageInput(dataset.id, url));

    const second = await db.addPage(pageInput(dataset.id, url));

    expect(second.id).toBe(first.id);
    expect(await db.listPagesForDataset(dataset.id)).toHaveLength(1);
  });

  it("keeps the same url in different datasets apart", async () => {
    const one = await freshDataset("One");
    const two = await freshDataset("Two");
    const url = "https://a.example/shared";

    const pageOne = await db.addPage(pageInput(one.id, url));
    const pageTwo = await db.addPage(pageInput(two.id, url));

    expect(pageTwo.id).not.toBe(pageOne.id);
  });

  it("replaces the snapshot on re-capture but keeps the page and its needles", async () => {
    const dataset = await freshDataset();
    const page = await db.addPage(pageInput(dataset.id, "https://a.example/re"));
    await db.putPageSnapshot({
      pageId: page.id,
      datasetId: dataset.id,
      url: page.url,
      capturedAt: page.capturedAt,
      html: "<html>old</html>",
    });
    const question = await db.addQuestion(dataset.id, page.id, {
      question: "Q?",
      shortAnswers: ["A"],
    });

    await db.recapturePage(page.id, { html: "<html>new</html>", title: "New title" });

    expect(required(await db.getPageSnapshot(page.id)).html).toBe("<html>new</html>");
    const pages = await db.listPagesForDataset(dataset.id);
    expect(pages[0].id).toBe(page.id);
    expect(pages[0].title).toBe("New title");
    expect(await db.listQuestionsForPage(page.id)).toHaveLength(1);
    expect((await db.listQuestionsForPage(page.id))[0].id).toBe(question.id);
  });

  it("deletes a page along with its snapshot and needles", async () => {
    const dataset = await freshDataset();
    const page = await db.addPage(pageInput(dataset.id, "https://a.example/del"));
    await db.putPageSnapshot({
      pageId: page.id,
      datasetId: dataset.id,
      url: page.url,
      capturedAt: page.capturedAt,
      html: "<html>hay</html>",
    });
    await db.addQuestion(dataset.id, page.id, { question: "Q?", shortAnswers: ["A"] });

    await db.deletePage(page.id);

    expect(await db.listPagesForDataset(dataset.id)).toHaveLength(0);
    expect(await db.getPageSnapshot(page.id)).toBeUndefined();
    expect(await db.listQuestionsForDataset(dataset.id)).toHaveLength(0);
  });
});

describe("questions", () => {
  it("hangs several needles off one page", async () => {
    const dataset = await freshDataset();
    const page = await db.addPage(pageInput(dataset.id, "https://a.example/multi"));

    await db.addQuestion(dataset.id, page.id, {
      question: "First?",
      shortAnswers: ["1"],
    });
    await db.addQuestion(dataset.id, page.id, {
      question: "Second?",
      shortAnswers: ["2"],
    });

    expect(await db.listQuestionsForPage(page.id)).toHaveLength(2);
  });

  it("defaults a new needle to empty and not exportable", async () => {
    const dataset = await freshDataset();
    const page = await db.addPage(pageInput(dataset.id, "https://a.example/blank"));

    const question = await db.addQuestion(dataset.id, page.id);

    expect(question.question).toBe("");
    expect(question.shortAnswers).toEqual([]);
    expect(question.target).toBeNull();
    expect(db.isQuestionComplete(question)).toBe(false);
  });

  it("updates a needle without letting its ids be overwritten", async () => {
    const dataset = await freshDataset();
    const page = await db.addPage(pageInput(dataset.id, "https://a.example/upd"));
    const question = await db.addQuestion(dataset.id, page.id);

    const updated = await db.updateQuestion(
      question.id,
      // Deliberately malformed: ids must survive an update that tries to
      // change them, or a needle could be moved to another page or dataset.
      /** @type {any} */ ({
        question: "How wide?",
        shortAnswers: ["2.5 pm"],
        id: "hacked",
        pageId: "hacked",
        datasetId: "hacked",
      })
    );

    expect(updated.id).toBe(question.id);
    expect(updated.pageId).toBe(page.id);
    expect(updated.datasetId).toBe(dataset.id);
    expect(updated.question).toBe("How wide?");
  });

  it("rejects updating a needle that does not exist", async () => {
    await expect(db.updateQuestion("nope", {})).rejects.toThrow(
      "Question nope not found"
    );
  });

  it("deletes a needle", async () => {
    const dataset = await freshDataset();
    const page = await db.addPage(pageInput(dataset.id, "https://a.example/d"));
    const question = await db.addQuestion(dataset.id, page.id);

    await db.deleteQuestion(question.id);

    expect(await db.listQuestionsForPage(page.id)).toHaveLength(0);
  });
});

describe("isQuestionComplete", () => {
  /**
   * @param {Partial<import("../src/@types").QuestionRecord>} overrides
   */
  const question = (overrides) => ({
    id: "q",
    datasetId: "d",
    pageId: "p",
    question: "",
    shortAnswers: [],
    yesNoAnswers: [],
    evidence: "",
    infoType: "",
    target: null,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  });

  it("needs both a question and an answer", () => {
    expect(
      db.isQuestionComplete(question({ question: "Q?", shortAnswers: ["A"] }))
    ).toBe(true);
    expect(db.isQuestionComplete(question({ question: "Q?" }))).toBe(false);
    expect(db.isQuestionComplete(question({ shortAnswers: ["A"] }))).toBe(false);
  });

  it("accepts a yes/no answer in place of a short answer", () => {
    expect(
      db.isQuestionComplete(question({ question: "Is it?", yesNoAnswers: ["yes"] }))
    ).toBe(true);
  });

  it("does not count whitespace as content", () => {
    expect(
      db.isQuestionComplete(question({ question: "   ", shortAnswers: ["A"] }))
    ).toBe(false);
    expect(
      db.isQuestionComplete(question({ question: "Q?", shortAnswers: ["  "] }))
    ).toBe(false);
  });
});

describe("countQuestions", () => {
  it("counts total and exportable needles", async () => {
    const dataset = await freshDataset();
    const page = await db.addPage(pageInput(dataset.id, "https://a.example/c"));
    await db.addQuestion(dataset.id, page.id, {
      question: "Q?",
      shortAnswers: ["A"],
    });
    await db.addQuestion(dataset.id, page.id, { question: "No answer?" });

    expect(await db.countQuestions(dataset.id)).toEqual({ total: 2, complete: 1 });
  });
});

describe("deleteDataset", () => {
  it("removes the dataset and everything captured in it", async () => {
    const dataset = await freshDataset();
    const other = await freshDataset("Survivor");
    const page = await db.addPage(pageInput(dataset.id, "https://a.example/x"));
    await db.putPageSnapshot({
      pageId: page.id,
      datasetId: dataset.id,
      url: page.url,
      capturedAt: page.capturedAt,
      html: "<html>hay</html>",
    });
    await db.addQuestion(dataset.id, page.id, {
      question: "Q?",
      shortAnswers: ["A"],
    });
    const otherPage = await db.addPage(pageInput(other.id, "https://b.example/y"));

    await db.deleteDataset(dataset.id);

    const remaining = await db.listDatasets();
    expect(remaining.some((entry) => entry.id === dataset.id)).toBe(false);
    expect(await db.listPagesForDataset(dataset.id)).toHaveLength(0);
    expect(await db.listQuestionsForDataset(dataset.id)).toHaveLength(0);
    expect(await db.getPageSnapshot(page.id)).toBeUndefined();
    // The other dataset is untouched.
    expect(await db.listPagesForDataset(other.id)).toHaveLength(1);
    expect((await db.listPagesForDataset(other.id))[0].id).toBe(otherPage.id);
  });
});
