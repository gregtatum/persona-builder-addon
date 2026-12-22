export {
  NeedleHaystackDataset,
  NeedleHaystackRow,
  NeedleTarget,
} from "./dataset";

import { NeedleTarget } from "./dataset";

/** A named collection of pages and the questions asked about them. */
export interface DatasetRecord {
  id: string;
  name: string;
  createdAt: string;
}

/**
 * One captured page — the haystack. Stored once per URL per dataset, so that
 * several questions can share a snapshot rather than duplicating the HTML.
 */
export interface PageRecord {
  id: string;
  datasetId: string;
  url: string;
  title: string;
  capturedAt: string;
}

export type PageInput = Omit<PageRecord, "id"> & { id?: string };

/** The SingleFile HTML for a page, split out so page lists stay cheap to read. */
export interface PageSnapshotRecord {
  pageId: string;
  datasetId: string;
  url: string;
  capturedAt: string;
  html: string;
}

/**
 * One question about one page — the needle. Becomes a single row in the
 * exported dataset.
 */
export interface QuestionRecord {
  id: string;
  datasetId: string;
  pageId: string;
  question: string;
  shortAnswers: string[];
  yesNoAnswers: string[];
  evidence: string;
  infoType: string;
  target: NeedleTarget | null;
  createdAt: string;
  updatedAt: string;
}

export type QuestionInput = Partial<Omit<QuestionRecord, "datasetId" | "pageId">>;

/**
 * What the content script returns for one capture: the serialized page plus
 * whatever could be worked out about the selection, if there was one.
 */
export interface CaptureResult {
  html: string;
  title: string;
  url: string;
  /** The selected text, which usually is the answer. Empty when nothing was selected. */
  selection: string;
  /** Text of the block the selection sits in, which usually is the evidence. */
  evidence: string;
  target: NeedleTarget | null;
}

/** A capture waiting for a human to write a question against it. */
export interface PendingCapture {
  datasetId: string;
  pageId: string;
  url: string;
  title: string;
  selection: string;
  evidence: string;
  target: NeedleTarget | null;
  capturedAt: string;
  /** True when this URL was already in the dataset and its haystack was kept. */
  reusedSnapshot: boolean;
}
