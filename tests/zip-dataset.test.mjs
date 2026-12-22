import {
  buildDatasetZip,
  buildExport,
  buildFileName,
  parseDatasetZip,
  slugify,
} from "../src/zip-dataset.mjs";
import { zipTree } from "./helpers/zip-tree.mjs";

const dataset = {
  id: "dataset-1",
  name: "Firefox Docs",
  createdAt: "2026-01-01T00:00:00.000Z",
};

/**
 * @param {string} id
 * @param {string} url
 * @param {string} title
 */
function page(id, url, title) {
  return {
    id,
    datasetId: dataset.id,
    url,
    title,
    capturedAt: "2026-01-02T00:00:00.000Z",
  };
}

/**
 * @param {string} id
 * @param {string} pageId
 * @param {Partial<import("../src/@types").QuestionRecord>} overrides
 */
function question(id, pageId, overrides = {}) {
  return {
    id,
    datasetId: dataset.id,
    pageId,
    question: "How wide was the beam?",
    shortAnswers: ["About 2.5 pm"],
    yesNoAnswers: [],
    evidence: "The de Broglie wavelength was about 2.5 pm.",
    infoType: "number",
    target: null,
    createdAt: "2026-01-02T00:00:00.000Z",
    updatedAt: "2026-01-03T00:00:00.000Z",
    ...overrides,
  };
}

describe("slugify", () => {
  it("makes a filesystem-safe slug", () => {
    expect(slugify("Wave–particle duality!")).toBe("wave-particle-duality");
    expect(slugify("  Trailing  ")).toBe("trailing");
    expect(slugify("???")).toBe("");
  });

  it("caps the length without leaving a trailing hyphen", () => {
    const slug = slugify(`${"a".repeat(58)} tail`);

    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("buildFileName", () => {
  it("numbers the file and names it after the title", () => {
    expect(buildFileName(0, page("p", "https://e.com/x", "Wave–particle duality"))).toBe(
      "000_wave-particle-duality.html"
    );
    expect(buildFileName(12, page("p", "https://e.com/x", "Second"))).toBe(
      "012_second.html"
    );
  });

  it("falls back to the url when there is no usable title", () => {
    expect(buildFileName(1, page("p", "https://e.com/docs/a", "!!!"))).toBe(
      "001_e-com-docs-a.html"
    );
  });
});

describe("buildExport", () => {
  it("writes one row per question, sharing the page file", () => {
    const pages = [page("p1", "https://e.com/a", "Article A")];
    const questions = [
      question("q1", "p1"),
      question("q2", "p1", { question: "When?", shortAnswers: ["1999"] }),
    ];

    const { rows, files } = buildExport(dataset, pages, questions);

    expect(files).toEqual([{ pageId: "p1", path: "firefox-docs/000_article-a.html" }]);
    expect(rows).toHaveLength(2);
    expect(rows[0].file).toBe("firefox-docs/000_article-a.html");
    expect(rows[1].file).toBe("firefox-docs/000_article-a.html");
    expect(rows.map((row) => row.id)).toEqual(["q1", "q2"]);
  });

  it("shapes a row the way the eval task reads it", () => {
    const pages = [page("p1", "https://e.com/a", "Article A")];

    const { rows } = buildExport(dataset, pages, [
      question("q1", "p1", {
        target: { selector: "main > p:nth-of-type(2)", tag: "p", text: "2.5 pm" },
      }),
    ]);

    expect(rows[0]).toEqual({
      file: "firefox-docs/000_article-a.html",
      id: "q1",
      title: "Article A",
      url: "https://e.com/a",
      question: "How wide was the beam?",
      short_answers: ["About 2.5 pm"],
      yes_no_answers: [],
      evidence: "The de Broglie wavelength was about 2.5 pm.",
      info_type: "number",
      dataset_name: "Firefox Docs",
      target: { selector: "main > p:nth-of-type(2)", tag: "p", text: "2.5 pm" },
      model: "human",
      generated_at: "2026-01-03T00:00:00.000Z",
    });
  });

  it("leaves out needles that could not be judged", () => {
    const pages = [page("p1", "https://e.com/a", "Article A")];
    const questions = [
      question("q1", "p1"),
      question("q2", "p1", { shortAnswers: [] }),
      question("q3", "p1", { question: "  " }),
    ];

    const { rows, skippedQuestions } = buildExport(dataset, pages, questions);

    expect(rows.map((row) => row.id)).toEqual(["q1"]);
    expect(skippedQuestions).toBe(2);
  });

  it("leaves out pages that no exportable needle points at", () => {
    const pages = [
      page("p1", "https://e.com/a", "Has one"),
      page("p2", "https://e.com/b", "Has none"),
    ];

    const { rows, files, skippedPages } = buildExport(dataset, pages, [
      question("q1", "p1"),
    ]);

    expect(files).toHaveLength(1);
    expect(rows).toHaveLength(1);
    expect(skippedPages).toBe(1);
  });

  it("numbers files over the pages that are actually written", () => {
    const pages = [
      page("p1", "https://e.com/a", "Skipped"),
      page("p2", "https://e.com/b", "First kept"),
      page("p3", "https://e.com/c", "Second kept"),
    ];

    const { files } = buildExport(dataset, pages, [
      question("q2", "p2"),
      question("q3", "p3"),
    ]);

    expect(files.map((file) => file.path)).toEqual([
      "firefox-docs/000_first-kept.html",
      "firefox-docs/001_second-kept.html",
    ]);
  });

  it("trims answers and drops empty ones", () => {
    const pages = [page("p1", "https://e.com/a", "A")];

    const { rows } = buildExport(dataset, pages, [
      question("q1", "p1", { shortAnswers: ["  2.5 pm ", "", "  "] }),
    ]);

    expect(rows[0].short_answers).toEqual(["2.5 pm"]);
  });

  it("keeps yes/no answers in their own field", () => {
    const pages = [page("p1", "https://e.com/a", "A")];

    const { rows } = buildExport(dataset, pages, [
      question("q1", "p1", { shortAnswers: [], yesNoAnswers: ["yes"] }),
    ]);

    expect(rows[0].yes_no_answers).toEqual(["yes"]);
    expect(rows[0].short_answers).toEqual([]);
  });
});

describe("buildDatasetZip", () => {
  const pages = [
    page("p1", "https://e.com/a", "Article A"),
    page("p2", "https://e.com/b", "Article B"),
  ];
  const questions = [question("q1", "p1"), question("q2", "p2")];
  /** @type {Record<string, string | undefined>} */
  const html = { p1: "<html>A</html>", p2: "<html>B</html>" };

  it("lays the zip out so it unpacks into data/page_qa", async () => {
    const { blob } = await buildDatasetZip(
      dataset,
      pages,
      questions,
      async (pageId) => html[pageId]
    );

    expect(await zipTree(blob)).toBe(
      [
        ".",
        "├── firefox-docs",
        "│   ├── 000_article-a.html",
        "│   └── 001_article-b.html",
        "└── firefox-docs.json",
      ].join("\n")
    );
  });

  it("reports what it wrote and what it left out", async () => {
    const result = await buildDatasetZip(
      dataset,
      [...pages, page("p3", "https://e.com/c", "No needles")],
      questions,
      async (pageId) => html[pageId]
    );

    expect(result.rowCount).toBe(2);
    expect(result.pageCount).toBe(2);
    expect(result.skippedPages).toBe(1);
  });

  it("drops rows whose haystack went missing rather than writing a dangling file reference", async () => {
    const result = await buildDatasetZip(dataset, pages, questions, async (pageId) =>
      pageId === "p1" ? html.p1 : undefined
    );

    const { pages: parsed } = await parseDatasetZip(result.blob);

    expect(result.rowCount).toBe(1);
    expect(result.skippedPages).toBe(1);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].html).toBe("<html>A</html>");
  });
});

describe("parseDatasetZip", () => {
  it("round-trips a dataset", async () => {
    const pages = [
      page("p1", "https://e.com/a", "Article A"),
      page("p2", "https://e.com/b", "Article B"),
    ];
    const questions = [
      question("q1", "p1", {
        target: { selector: "main > p", tag: "p", text: "2.5 pm" },
      }),
      question("q2", "p1", {
        question: "Yes or no?",
        shortAnswers: [],
        yesNoAnswers: ["yes"],
      }),
      question("q3", "p2", { question: "Where?", shortAnswers: ["Oregon"] }),
    ];
    /** @type {Record<string, string | undefined>} */
    const html = { p1: "<html>A</html>", p2: "<html>B</html>" };

    const { blob } = await buildDatasetZip(
      dataset,
      pages,
      questions,
      async (pageId) => html[pageId]
    );
    const parsed = await parseDatasetZip(blob);

    expect(parsed.name).toBe("Firefox Docs");
    expect(parsed.pages).toHaveLength(2);

    const [first, second] = parsed.pages;
    expect(first.url).toBe("https://e.com/a");
    expect(first.title).toBe("Article A");
    expect(first.html).toBe("<html>A</html>");
    expect(first.questions).toHaveLength(2);
    expect(first.questions[0]).toEqual({
      id: "q1",
      question: "How wide was the beam?",
      shortAnswers: ["About 2.5 pm"],
      yesNoAnswers: [],
      evidence: "The de Broglie wavelength was about 2.5 pm.",
      infoType: "number",
      target: { selector: "main > p", tag: "p", text: "2.5 pm" },
      updatedAt: "2026-01-03T00:00:00.000Z",
    });
    expect(first.questions[1].yesNoAnswers).toEqual(["yes"]);
    expect(second.questions).toHaveLength(1);
  });

  it("falls back to the json filename when rows carry no dataset name", async () => {
    const rows = [
      {
        file: "some-suite/000_a.html",
        id: "r1",
        title: "A",
        url: "https://e.com/a",
        question: "Q?",
        short_answers: ["A"],
      },
    ];
    const blob = await zipOf({
      "some-suite.json": JSON.stringify(rows),
      "some-suite/000_a.html": "<html>A</html>",
    });

    const parsed = await parseDatasetZip(blob);

    expect(parsed.name).toBe("some-suite");
    expect(parsed.pages[0].html).toBe("<html>A</html>");
  });

  it("reads a hand-written dataset that has no sidecar fields", async () => {
    const rows = [
      {
        file: "d/000_a.html",
        id: "r1",
        title: "A",
        url: "https://e.com/a",
        question: "Q?",
        short_answers: ["A"],
      },
    ];
    const blob = await zipOf({
      "d.json": JSON.stringify(rows),
      "d/000_a.html": "<html>A</html>",
    });

    const parsed = await parseDatasetZip(blob);

    expect(parsed.pages[0].questions[0].target).toBeNull();
    expect(parsed.pages[0].questions[0].infoType).toBe("");
    expect(parsed.pages[0].questions[0].yesNoAnswers).toEqual([]);
  });

  it("tolerates a row whose html file is absent", async () => {
    const rows = [
      {
        file: "d/000_missing.html",
        id: "r1",
        title: "A",
        url: "https://e.com/a",
        question: "Q?",
        short_answers: ["A"],
      },
    ];
    const blob = await zipOf({ "d.json": JSON.stringify(rows) });

    const parsed = await parseDatasetZip(blob);

    expect(parsed.pages[0].html).toBeUndefined();
    expect(parsed.pages[0].questions).toHaveLength(1);
  });

  it("refuses a zip with no dataset json", async () => {
    const blob = await zipOf({ "d/000_a.html": "<html>A</html>" });

    await expect(parseDatasetZip(blob)).rejects.toThrow(
      "No dataset .json found at the root of the zip"
    );
  });

  it("refuses a dataset json that is not an array of rows", async () => {
    const blob = await zipOf({ "d.json": JSON.stringify({ rows: [] }) });

    await expect(parseDatasetZip(blob)).rejects.toThrow(
      "Dataset .json must contain an array of rows"
    );
  });
});

/**
 * Build a zip from a path -> contents map, for fixtures this module did not write.
 * @param {Record<string, string>} files
 * @returns {Promise<Blob>}
 */
async function zipOf(files) {
  const {
    BlobReader,
    BlobWriter,
    ZipWriter,
    configure,
  } = await import("../vendor/zipjs/index.js");
  configure({ useWebWorkers: false });
  const writer = new ZipWriter(new BlobWriter("application/zip"));
  for (const [path, contents] of Object.entries(files)) {
    await writer.add(path, new BlobReader(new Blob([contents])));
  }
  return writer.close();
}
