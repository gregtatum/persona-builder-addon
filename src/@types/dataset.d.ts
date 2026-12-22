/**
 * The on-disk format consumed by the `page_qa_needle_haystack` eval task in the
 * evals repo (`tasks/assistant/page_qa/page_qa_needle_haystack.py`).
 *
 * A dataset exports as a zip that unpacks directly into `data/page_qa/`:
 *
 * needle-haystack-firefox-docs.zip
 * ├── firefox-docs.json
 * └── firefox-docs
 *     ├── 000_wave-particle-duality.html
 *     └── 001_about-config.html
 *
 * The JSON is a bare array of rows. Point a suite at it with:
 *
 *   data:
 *     datasets:
 *       - path: data/page_qa/firefox-docs.json
 *
 * At eval time each row's `file` is served verbatim over localhost as
 * text/html and `question` is typed into the sidebar with that page as
 * context. A judge then scores the response against `short_answers` /
 * `yes_no_answers`, using `evidence` as supporting context.
 *
 * One row is one question, not one page. Several questions about the same page
 * are several rows sharing a `file`.
 */
export type NeedleHaystackDataset = NeedleHaystackRow[];

export interface NeedleHaystackRow {
  /** Path to the HTML haystack, relative to `data/page_qa/`. */
  file: string;
  /** Stable row id. Unique across the dataset. */
  id: string;
  /** Title of the original page, surfaced in eval previews. */
  title: string;
  /** The original URL the snapshot was taken from. Not what gets served. */
  url: string;
  /** The question a human wrote. Typed into the sidebar verbatim. */
  question: string;
  /** Accepted answers. The judge treats any of them as correct. */
  short_answers: string[];
  /** Accepted answers for yes/no questions. Takes precedence when non-empty. */
  yes_no_answers: string[];
  /** The passage on the page that supports the answer. May be empty. */
  evidence: string;
  /** One of INFO_TYPES. Used to slice accuracy in the report. May be empty. */
  info_type: string;
  /** Which dataset this row was built in. Survives concatenating datasets. */
  dataset_name: string;
  /**
   * Where the needle lives in the haystack. Sidecar data: nothing in the eval
   * reads it today. Computed against the saved HTML, so it stays valid for the
   * life of the snapshot — but says nothing about the live page.
   */
  target: NeedleTarget | null;
  /** Provenance. Always "human" for rows this extension builds. */
  model: string;
  /** ISO timestamp of when the question was last edited. */
  generated_at: string;
}

export interface NeedleTarget {
  /** A CSS selector that resolves against the saved HTML. */
  selector: string;
  /** Tag name of the target element, e.g. "p" or "img". */
  tag: string;
  /** Text of the target element, for verifying the selector still fits. */
  text: string;
}
