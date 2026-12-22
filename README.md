# Needle Haystack Builder

A Firefox extension for hand-building datasets for the `page_qa_needle_haystack`
eval suite: capture a page as the haystack, write a question, write the answer.

Everything a row needs is collected by a human while browsing. The page is
stored as a self-contained [SingleFile](https://github.com/gildas-lormeau/SingleFile)
snapshot, so the haystack that gets served at eval time is exactly the page you
were looking at when you wrote the question.

## Using the addon

[Install the latest addon from the releases page](https://github.com/gregtatum/needle-haystack-builder/releases)
by clicking the .xpi file. A default dataset is created on first use.

The fast path, when the answer is text on the page:

1. Select the answer on the page.
2. Press **F2** (or right-click the selection and choose **Add needle from "…"**).
3. The popup opens with the answer filled in and the surrounding passage as
   evidence. Type the question and hit **Save needle** (or Ctrl/Cmd+Enter).

The answer is often not selectable text — a value in a chart image, a chosen
option in a form field, something rendered to a canvas. Nothing about the flow
requires a selection:

- Press F2 with nothing selected, or right-click an image or form field and
  choose **Add needle from this element**, and the form opens with empty fields
  for you to type into.
- Or just capture the page and leave it. Pages with no questions sit in the
  dataset until you come back and write them from the dataset page, where every
  field is editable and **+ Add a question about this page** needs no re-capture.

Click **Open dataset** in the popup to get to the dataset page, where you can
rename the dataset, edit or delete needles, preview the exported JSON, and
export or import a zip.

A few behaviours worth knowing:

- **The toolbar badge counts exportable needles**, not pages. A needle with no
  question, or no answer, cannot be judged, so it does not count and is left out
  of the export. The dataset page marks those rows and the export tells you how
  many it skipped.
- **Capturing a URL you already have reuses the stored snapshot** rather than
  re-serializing the page, so questions already written against it keep pointing
  at the haystack they were written for. Use **Re-capture** on the dataset page
  when you actually want the live HTML.

## Using the exported zip

The export unpacks directly into `data/page_qa/` in the evals repo:

```
needle-haystack-firefox-docs.zip
├── firefox-docs.json
└── firefox-docs
    ├── 000_wave-particle-duality.html
    └── 001_about-config.html
```

Then point a new suite at it:

```yaml
data:
  datasets:
    - path: data/page_qa/firefox-docs.json
```

`firefox-docs.json` is a bare array of rows in the same shape as the synthesized
Wikipedia dataset, so the existing task module reads it unchanged. One row is
one question — several questions about the same page are several rows sharing a
`file`. See [src/@types/dataset.d.ts](./src/@types/dataset.d.ts) for the full
field list, and `tasks/assistant/page_qa/page_qa_needle_haystack.py` in the
evals repo for what consumes them.

```json
{
  "file": "firefox-docs/000_wave-particle-duality.html",
  "id": "0e8a…",
  "title": "Wave–particle duality",
  "url": "https://en.wikipedia.org/wiki/Wave%E2%80%93particle_duality",
  "question": "What was the de Broglie wavelength of the incident beam?",
  "short_answers": ["About 2.5 pm"],
  "yes_no_answers": [],
  "evidence": "The de Broglie wavelength of the incident beam was about 2.5 pm…",
  "info_type": "number",
  "dataset_name": "Firefox Docs",
  "target": {
    "selector": "html > body > main > p:nth-of-type(2)",
    "tag": "p",
    "text": "The de Broglie wavelength of the incident beam was about 2.5 pm…"
  },
  "model": "human",
  "generated_at": "2026-12-22T18:04:11.000Z"
}
```

`model` is `"human"` so these rows stay distinguishable from synthesized ones
when datasets are concatenated, and `dataset_name` says which dataset a row came
from for the same reason. The eval ignores both, along with `target` — rows load
into a pandas DataFrame, so extra fields ride along as unused columns.

### The `target` sidecar

`target` records where in the haystack the answer lives. Nothing reads it today;
it is there so a future consumer can ask questions like "how far down the page
was the needle" without re-deriving it.

It is computed against the **saved** HTML, never the live page. SingleFile does
not return the tree it was handed — it drops scripts, `removeFrames` deletes
every iframe (which shifts the sibling index of everything after it), and
`removeHiddenElements` and `compressHTML` remove nodes outright if they are ever
enabled. A selector taken from the live DOM would break silently the day one of
those changes.

So the capture stamps a marker attribute on the target element, lets it ride
through serialization, finds it again in the parsed output, computes the
selector there, and strips the marker back out before storing. The marker never
reaches the stored HTML: an attribute sitting on the one element holding the
answer would be a tell in a test about finding the answer. If the element did
not survive capture, `target` is `null` rather than a selector pointing at
whatever took its place.

Two consequences:

- Within this dataset the selector is permanently valid, because the snapshot is
  frozen. It says nothing about the live site — do not use these to re-scrape.
- On the path where a page was already captured, the selector comes from the
  live DOM and is checked against the stored snapshot before being kept. If it
  does not hold there, `target` is `null`.

## Developing this addon

Commands are run with [Task](https://taskfile.dev) (`brew install go-task`).

```sh
task setup
# Point to your Firefox
export FIREFOX_BIN="/Applications/Firefox.app/Contents/MacOS/firefox"
task start
```

Note that because the addon is installed as a temporary addon, your data will be
lost when you make changes and the addon does live reloading.

## Dev commands

Run `task` on its own to list these.

| Command | Description |
| --- | --- |
| `task setup` | Install the node dependencies |
| `task start` | Launch the extension with `web-ext run`; set `FIREFOX_BIN` to a specific Firefox binary if needed |
| `task check` | Type check, lint, and test — everything CI would run |
| `task test` | Run the Jest tests; `task test -- --watch` passes arguments through |
| `task ts` | Type-check with TypeScript |
| `task lint` | Lint the extension with `web-ext lint` |
| `task build` | Build an unsigned `.zip` into `dist/` |
| `task icons` | Regenerate the PNG icons from the SVGs (needs ImageMagick) |
| `task release` | Bump version, sync manifest, sign, tag, and publish release (needs AMO credentials) |
| `task clean` | Remove build artifacts |
| `task clean-profile` | Delete the dev Firefox profile and everything captured in it |

## Layout

| File | Role |
| --- | --- |
| `src/dataset-db.mjs` | IndexedDB: datasets, pages, snapshots, questions |
| `src/zip-dataset.mjs` | Flattening pages and questions into eval rows, and the zip |
| `src/selector.mjs` | Locating the needle in the haystack; the marker round trip |
| `src/content.mjs` | SingleFile capture, selection and context-menu targets |
| `src/background.js` | Shortcut, menus, capture orchestration, badge |
| `src/popup.*` | The capture form |
| `src/options.*` | The dataset page |
| `src/@types/dataset.d.ts` | The exported row format, and what the eval does with it |

## Releasing

The addon is signed
[as an unlisted addon](https://addons.mozilla.org/en-US/developers/addon/5cf4894eb64a4d3c9e26/edit).
Run `task release` to perform an automated release.
