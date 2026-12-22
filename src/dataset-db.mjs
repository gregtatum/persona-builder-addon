// @ts-check
/**
 * @import {DatasetRecord, PageRecord, PageInput, PageSnapshotRecord, QuestionRecord, QuestionInput} from "./@types"
 */

const DB_NAME = "needleHaystack";
const DB_VERSION = 1;

/** @type {IDBDatabase | null} */
let db = null;

/**
 * @returns {string}
 */
function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Open (and upgrade) the IndexedDB database.
 * @returns {Promise<IDBDatabase>}
 */
export function openDb() {
  if (db) {
    return Promise.resolve(db);
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => reject(request.error || new Error("Failed to open DB"));

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains("datasets")) {
        database.createObjectStore("datasets", { keyPath: "id" });
      }

      if (!database.objectStoreNames.contains("pages")) {
        const pages = database.createObjectStore("pages", { keyPath: "id" });
        pages.createIndex("byDataset", "datasetId", { unique: false });
        pages.createIndex("byDatasetUrl", ["datasetId", "url"], { unique: false });
      }

      if (!database.objectStoreNames.contains("pageSnapshots")) {
        const snapshots = database.createObjectStore("pageSnapshots", { keyPath: "pageId" });
        snapshots.createIndex("byDataset", "datasetId", { unique: false });
      }

      if (!database.objectStoreNames.contains("questions")) {
        const questions = database.createObjectStore("questions", { keyPath: "id" });
        questions.createIndex("byDataset", "datasetId", { unique: false });
        questions.createIndex("byPage", "pageId", { unique: false });
      }
    };

    request.onsuccess = () => {
      db = request.result;
      resolve(request.result);
    };
  });
}

/** Close the cached database connection (useful for tests). */
export function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}

/**
 * Promisify an IndexedDB request.
 * @template T
 * @param {IDBRequest<T>} request
 * @returns {Promise<T>}
 */
function req(request) {
  return new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
    request.onsuccess = () => resolve(request.result);
  });
}

/**
 * Run `body` inside one transaction and resolve once it has committed.
 *
 * Everything awaited inside `body` must be a request on `tx` itself. Awaiting
 * anything else lets the event loop turn, which deactivates the transaction.
 * @template T
 * @param {"readonly" | "readwrite"} mode
 * @param {string[]} storeNames
 * @param {(tx: IDBTransaction) => Promise<T>} body
 * @returns {Promise<T>}
 */
async function withTransaction(mode, storeNames, body) {
  const database = await openDb();
  const tx = database.transaction(storeNames, mode);
  const committed = /** @type {Promise<void>} */ (
    new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Transaction failed"));
      tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
    })
  );
  const result = await body(tx);
  await committed;
  return result;
}

/* -------------------------------------------------------------------------- */
/* Datasets                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * @param {string} name
 * @returns {Promise<DatasetRecord>}
 */
export async function addDataset(name) {
  /** @type {DatasetRecord} */
  const dataset = {
    id: makeId(),
    name,
    createdAt: new Date().toISOString(),
  };
  await withTransaction("readwrite", ["datasets"], async (tx) => {
    await req(tx.objectStore("datasets").put(dataset));
  });
  return dataset;
}

/**
 * @returns {Promise<DatasetRecord[]>}
 */
export async function listDatasets() {
  const all = await withTransaction("readonly", ["datasets"], (tx) =>
    req(/** @type {IDBRequest<DatasetRecord[]>} */ (tx.objectStore("datasets").getAll()))
  );
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * @param {string} datasetId
 * @returns {Promise<DatasetRecord | undefined>}
 */
export function getDataset(datasetId) {
  return withTransaction("readonly", ["datasets"], (tx) =>
    req(
      /** @type {IDBRequest<DatasetRecord | undefined>} */ (
        tx.objectStore("datasets").get(datasetId)
      )
    )
  );
}

/**
 * @param {string} datasetId
 * @param {string} name
 * @returns {Promise<void>}
 */
export async function updateDatasetName(datasetId, name) {
  await withTransaction("readwrite", ["datasets"], async (tx) => {
    const store = tx.objectStore("datasets");
    const dataset = await req(
      /** @type {IDBRequest<DatasetRecord | undefined>} */ (store.get(datasetId))
    );
    if (!dataset) {
      throw new Error(`Dataset ${datasetId} not found`);
    }
    dataset.name = name;
    await req(store.put(dataset));
  });
}

/**
 * Delete a dataset along with every page, snapshot and question in it.
 * @param {string} datasetId
 * @returns {Promise<void>}
 */
export async function deleteDataset(datasetId) {
  await withTransaction(
    "readwrite",
    ["datasets", "pages", "pageSnapshots", "questions"],
    async (tx) => {
      const range = IDBKeyRange.only(datasetId);
      const pages = await req(
        /** @type {IDBRequest<PageRecord[]>} */ (
          tx.objectStore("pages").index("byDataset").getAll(range)
        )
      );
      for (const page of pages) {
        await req(tx.objectStore("pages").delete(page.id));
        await req(tx.objectStore("pageSnapshots").delete(page.id));
      }

      const questions = await req(
        /** @type {IDBRequest<QuestionRecord[]>} */ (
          tx.objectStore("questions").index("byDataset").getAll(range)
        )
      );
      for (const question of questions) {
        await req(tx.objectStore("questions").delete(question.id));
      }

      await req(tx.objectStore("datasets").delete(datasetId));
    }
  );
}

/* -------------------------------------------------------------------------- */
/* Pages                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * @param {string} datasetId
 * @param {string} url
 * @returns {Promise<PageRecord | undefined>}
 */
export function findPageByUrl(datasetId, url) {
  return withTransaction("readonly", ["pages"], (tx) =>
    req(
      /** @type {IDBRequest<PageRecord | undefined>} */ (
        tx.objectStore("pages").index("byDatasetUrl").get(IDBKeyRange.only([datasetId, url]))
      )
    )
  );
}

/**
 * Add a page, or return the one already stored for this dataset and URL.
 *
 * Capturing a URL twice reuses the existing page so that questions already
 * written against it keep pointing at the haystack they were written for. Use
 * `recapturePage` to deliberately replace the snapshot.
 * @param {PageInput} page
 * @returns {Promise<PageRecord>}
 */
export async function addPage(page) {
  const existing = await findPageByUrl(page.datasetId, page.url);
  if (existing) {
    return existing;
  }
  /** @type {PageRecord} */
  const record = { ...page, id: page.id || makeId() };
  await withTransaction("readwrite", ["pages"], async (tx) => {
    await req(tx.objectStore("pages").put(record));
  });
  return record;
}

/**
 * @param {string} datasetId
 * @returns {Promise<PageRecord[]>}
 */
export async function listPagesForDataset(datasetId) {
  const pages = await withTransaction("readonly", ["pages"], (tx) =>
    req(
      /** @type {IDBRequest<PageRecord[]>} */ (
        tx.objectStore("pages").index("byDataset").getAll(IDBKeyRange.only(datasetId))
      )
    )
  );
  return pages.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

/**
 * Delete a page, its snapshot, and every question asked about it.
 * @param {string} pageId
 * @returns {Promise<void>}
 */
export async function deletePage(pageId) {
  await withTransaction(
    "readwrite",
    ["pages", "pageSnapshots", "questions"],
    async (tx) => {
      const questions = await req(
        /** @type {IDBRequest<QuestionRecord[]>} */ (
          tx.objectStore("questions").index("byPage").getAll(IDBKeyRange.only(pageId))
        )
      );
      for (const question of questions) {
        await req(tx.objectStore("questions").delete(question.id));
      }
      await req(tx.objectStore("pageSnapshots").delete(pageId));
      await req(tx.objectStore("pages").delete(pageId));
    }
  );
}

/**
 * Replace a page's snapshot and title with a freshly captured one. The page id
 * is kept, so existing questions follow the new haystack.
 * @param {string} pageId
 * @param {{ html: string; title?: string }} capture
 * @returns {Promise<void>}
 */
export async function recapturePage(pageId, capture) {
  const capturedAt = new Date().toISOString();
  await withTransaction("readwrite", ["pages", "pageSnapshots"], async (tx) => {
    const pages = tx.objectStore("pages");
    const page = await req(
      /** @type {IDBRequest<PageRecord | undefined>} */ (pages.get(pageId))
    );
    if (!page) {
      throw new Error(`Page ${pageId} not found`);
    }
    page.capturedAt = capturedAt;
    if (capture.title) {
      page.title = capture.title;
    }
    await req(pages.put(page));
    await req(
      tx.objectStore("pageSnapshots").put({
        pageId,
        datasetId: page.datasetId,
        url: page.url,
        capturedAt,
        html: capture.html,
      })
    );
  });
}

/* -------------------------------------------------------------------------- */
/* Snapshots                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * @param {PageSnapshotRecord} snapshot
 * @returns {Promise<void>}
 */
export async function putPageSnapshot(snapshot) {
  await withTransaction("readwrite", ["pageSnapshots"], async (tx) => {
    await req(tx.objectStore("pageSnapshots").put(snapshot));
  });
}

/**
 * @param {string} pageId
 * @returns {Promise<PageSnapshotRecord | undefined>}
 */
export function getPageSnapshot(pageId) {
  return withTransaction("readonly", ["pageSnapshots"], (tx) =>
    req(
      /** @type {IDBRequest<PageSnapshotRecord | undefined>} */ (
        tx.objectStore("pageSnapshots").get(pageId)
      )
    )
  );
}

/* -------------------------------------------------------------------------- */
/* Questions                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * @param {string} datasetId
 * @param {string} pageId
 * @param {QuestionInput} [input]
 * @returns {Promise<QuestionRecord>}
 */
export async function addQuestion(datasetId, pageId, input = {}) {
  const now = new Date().toISOString();
  /** @type {QuestionRecord} */
  const record = {
    id: input.id || makeId(),
    datasetId,
    pageId,
    question: input.question || "",
    shortAnswers: input.shortAnswers || [],
    yesNoAnswers: input.yesNoAnswers || [],
    evidence: input.evidence || "",
    infoType: input.infoType || "",
    target: input.target || null,
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now,
  };
  await withTransaction("readwrite", ["questions"], async (tx) => {
    await req(tx.objectStore("questions").put(record));
  });
  return record;
}

/**
 * @param {string} questionId
 * @param {QuestionInput} updates
 * @returns {Promise<QuestionRecord>}
 */
export function updateQuestion(questionId, updates) {
  return withTransaction("readwrite", ["questions"], async (tx) => {
    const store = tx.objectStore("questions");
    const current = await req(
      /** @type {IDBRequest<QuestionRecord | undefined>} */ (store.get(questionId))
    );
    if (!current) {
      throw new Error(`Question ${questionId} not found`);
    }
    /** @type {QuestionRecord} */
    const next = {
      ...current,
      ...updates,
      id: current.id,
      datasetId: current.datasetId,
      pageId: current.pageId,
      updatedAt: updates.updatedAt || new Date().toISOString(),
    };
    await req(store.put(next));
    return next;
  });
}

/**
 * @param {string} questionId
 * @returns {Promise<void>}
 */
export async function deleteQuestion(questionId) {
  await withTransaction("readwrite", ["questions"], async (tx) => {
    await req(tx.objectStore("questions").delete(questionId));
  });
}

/**
 * @param {string} datasetId
 * @returns {Promise<QuestionRecord[]>}
 */
export async function listQuestionsForDataset(datasetId) {
  const questions = await withTransaction("readonly", ["questions"], (tx) =>
    req(
      /** @type {IDBRequest<QuestionRecord[]>} */ (
        tx.objectStore("questions").index("byDataset").getAll(IDBKeyRange.only(datasetId))
      )
    )
  );
  return questions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * @param {string} pageId
 * @returns {Promise<QuestionRecord[]>}
 */
export async function listQuestionsForPage(pageId) {
  const questions = await withTransaction("readonly", ["questions"], (tx) =>
    req(
      /** @type {IDBRequest<QuestionRecord[]>} */ (
        tx.objectStore("questions").index("byPage").getAll(IDBKeyRange.only(pageId))
      )
    )
  );
  return questions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Count the questions in a dataset that would actually export, i.e. that have
 * both a question and at least one answer.
 * @param {string} datasetId
 * @returns {Promise<{ total: number; complete: number }>}
 */
export async function countQuestions(datasetId) {
  const questions = await listQuestionsForDataset(datasetId);
  return {
    total: questions.length,
    complete: questions.filter(isQuestionComplete).length,
  };
}

/**
 * A row with no question, or no answer to compare against, cannot be judged —
 * the eval would score the model against "(none known)".
 * @param {QuestionRecord} question
 * @returns {boolean}
 */
export function isQuestionComplete(question) {
  const hasQuestion = Boolean(question.question.trim());
  const answers = [...question.shortAnswers, ...question.yesNoAnswers];
  const hasAnswer = answers.some((answer) => answer.trim());
  return hasQuestion && hasAnswer;
}
