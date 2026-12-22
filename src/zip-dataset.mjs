// @ts-check
/**
 * @import {DatasetRecord, PageRecord, QuestionRecord, NeedleHaystackRow} from "./@types"
 */
import {
  BlobReader as ZipBlobReader,
  BlobWriter as ZipBlobWriter,
  TextWriter as ZipTextWriter,
  ZipWriter,
  ZipReader,
  configure as configureZip,
} from "../vendor/zipjs/index.js";
import { isQuestionComplete } from "./dataset-db.mjs";

/** Longest slug kept for a file name, so deep URLs stay readable. */
const SLUG_LIMIT = 60;

/**
 * Lowercase, hyphen-separated, safe on every filesystem.
 * @param {string} value
 * @returns {string}
 */
export function slugify(value) {
  const slug = (value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, SLUG_LIMIT).replace(/-+$/, "");
}

/**
 * A readable file name for one page, prefixed with its position so the
 * directory sorts the way the dataset reads.
 * @param {number} index
 * @param {PageRecord} page
 * @returns {string}
 */
export function buildFileName(index, page) {
  const fromTitle = slugify(page.title);
  const fromUrl = (() => {
    try {
      const parsed = new URL(page.url);
      return slugify(`${parsed.hostname}${parsed.pathname}`);
    } catch {
      return "";
    }
  })();
  const slug = fromTitle || fromUrl || "page";
  return `${String(index).padStart(3, "0")}_${slug}.html`;
}

/**
 * Flatten a dataset into the rows the eval consumes: one row per question,
 * each pointing at the shared HTML file for its page.
 *
 * Questions that cannot be judged are left out rather than exported broken —
 * a row with no answer would be scored against "(none known)". Pages left
 * with no exportable question contribute no HTML file.
 *
 * @param {DatasetRecord} dataset
 * @param {PageRecord[]} pages
 * @param {QuestionRecord[]} questions
 * @returns {{
 *   rows: NeedleHaystackRow[];
 *   files: Array<{ pageId: string; path: string }>;
 *   skippedQuestions: number;
 *   skippedPages: number;
 * }}
 */
export function buildExport(dataset, pages, questions) {
  const slug = slugify(dataset.name) || "dataset";
  /** @type {Map<string, QuestionRecord[]>} */
  const questionsByPage = new Map();
  let skippedQuestions = 0;

  for (const question of questions) {
    if (!isQuestionComplete(question)) {
      skippedQuestions += 1;
      continue;
    }
    const list = questionsByPage.get(question.pageId) || [];
    list.push(question);
    questionsByPage.set(question.pageId, list);
  }

  /** @type {NeedleHaystackRow[]} */
  const rows = [];
  /** @type {Array<{ pageId: string; path: string }>} */
  const files = [];
  let skippedPages = 0;

  for (const page of pages) {
    const pageQuestions = questionsByPage.get(page.id);
    if (!pageQuestions || pageQuestions.length === 0) {
      skippedPages += 1;
      continue;
    }
    const path = `${slug}/${buildFileName(files.length, page)}`;
    files.push({ pageId: page.id, path });

    for (const question of pageQuestions) {
      rows.push({
        file: path,
        id: question.id,
        title: page.title,
        url: page.url,
        question: question.question.trim(),
        short_answers: question.shortAnswers
          .map((answer) => answer.trim())
          .filter(Boolean),
        yes_no_answers: question.yesNoAnswers
          .map((answer) => answer.trim())
          .filter(Boolean),
        evidence: question.evidence.trim(),
        info_type: question.infoType,
        dataset_name: dataset.name,
        target: question.target,
        model: "human",
        generated_at: question.updatedAt,
      });
    }
  }

  return { rows, files, skippedQuestions, skippedPages };
}

/**
 * @param {DatasetRecord} dataset
 * @param {PageRecord[]} pages
 * @param {QuestionRecord[]} questions
 * @returns {string}
 */
export function buildDatasetJson(dataset, pages, questions) {
  return JSON.stringify(buildExport(dataset, pages, questions).rows, null, 2);
}

/**
 * Build the zip. It unpacks directly into `data/page_qa/`:
 *
 *   <slug>.json
 *   <slug>/000_a-page.html
 *
 * so that each row's `file` resolves with no path rewriting on the way in.
 *
 * @param {DatasetRecord} dataset
 * @param {PageRecord[]} pages
 * @param {QuestionRecord[]} questions
 * @param {(pageId: string) => Promise<string | undefined>} getHtml
 * @returns {Promise<{
 *   blob: Blob;
 *   rowCount: number;
 *   pageCount: number;
 *   skippedQuestions: number;
 *   skippedPages: number;
 * }>}
 */
export async function buildDatasetZip(dataset, pages, questions, getHtml) {
  const slug = slugify(dataset.name) || "dataset";
  const { rows, files, skippedQuestions, skippedPages } = buildExport(
    dataset,
    pages,
    questions
  );

  // Read every snapshot before opening the writer: a page whose HTML has gone
  // missing must not leave a row pointing at a file that is not in the zip.
  /** @type {Array<{ path: string; html: string }>} */
  const snapshots = [];
  const missing = new Set();
  for (const file of files) {
    const html = await getHtml(file.pageId);
    if (html) {
      snapshots.push({ path: file.path, html });
    } else {
      missing.add(file.path);
    }
  }

  const writtenRows = rows.filter((row) => !missing.has(row.file));

  configureZip({ useWebWorkers: false });
  const writer = new ZipWriter(new ZipBlobWriter("application/zip"));

  await writer.add(
    `${slug}.json`,
    new ZipBlobReader(
      new Blob([JSON.stringify(writtenRows, null, 2)], {
        type: "application/json",
      })
    )
  );

  for (const { path, html } of snapshots) {
    await writer.add(
      path,
      new ZipBlobReader(new Blob([html], { type: "text/html" }))
    );
  }

  const blob = await writer.close();
  return {
    blob,
    rowCount: writtenRows.length,
    pageCount: snapshots.length,
    skippedQuestions: skippedQuestions + (rows.length - writtenRows.length),
    skippedPages: skippedPages + missing.size,
  };
}

/**
 * Read a dataset zip back into pages and questions.
 * @param {Blob} zipBlob
 * @returns {Promise<{
 *   name: string;
 *   pages: Array<{
 *     url: string;
 *     title: string;
 *     html: string | undefined;
 *     questions: Array<Partial<QuestionRecord>>;
 *   }>;
 * }>}
 */
export async function parseDatasetZip(zipBlob) {
  configureZip({ useWebWorkers: false });
  const reader = new ZipReader(new ZipBlobReader(zipBlob));
  const entries = await reader.getEntries();

  const jsonEntry = entries.find((entry) => /^[^/]+\.json$/.test(entry.filename));
  if (!jsonEntry?.getData) {
    throw new Error("No dataset .json found at the root of the zip");
  }

  const json = await jsonEntry.getData(new ZipTextWriter());
  const rows = JSON.parse(json || "[]");
  if (!Array.isArray(rows)) {
    throw new Error("Dataset .json must contain an array of rows");
  }

  const name =
    rows.find((row) => row?.dataset_name)?.dataset_name ||
    jsonEntry.filename.replace(/\.json$/, "");

  // Rows are per question; group them back onto the page they share.
  /** @type {Map<string, { url: string; title: string; questions: Array<Partial<QuestionRecord>> }>} */
  const byFile = new Map();
  for (const row of rows) {
    const file = typeof row?.file === "string" ? row.file : "";
    if (!file) {
      continue;
    }
    const page =
      byFile.get(file) ||
      /** @type {{ url: string; title: string; questions: Array<Partial<QuestionRecord>> }} */ ({
        url: row.url || "",
        title: row.title || row.url || file,
        questions: [],
      });
    page.questions.push({
      id: typeof row.id === "string" ? row.id : undefined,
      question: row.question || "",
      shortAnswers: Array.isArray(row.short_answers) ? row.short_answers : [],
      yesNoAnswers: Array.isArray(row.yes_no_answers) ? row.yes_no_answers : [],
      evidence: row.evidence || "",
      infoType: row.info_type || "",
      target: row.target || null,
      updatedAt: row.generated_at || new Date().toISOString(),
    });
    byFile.set(file, page);
  }

  /** @type {Array<{ url: string; title: string; html: string | undefined; questions: Array<Partial<QuestionRecord>> }>} */
  const pages = [];
  for (const [file, page] of byFile) {
    const htmlEntry = entries.find((entry) => entry.filename === file);
    const html = htmlEntry?.getData
      ? await htmlEntry.getData(new ZipTextWriter())
      : undefined;
    pages.push({ ...page, html });
  }

  await reader.close();
  return { name, pages };
}
