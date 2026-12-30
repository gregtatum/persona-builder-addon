/**
 * Render the popup and the dataset page against the fixture dataset and save a
 * PNG of each. Run it with `task screenshot`.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "artifacts", "screenshots");
const STAGE = join(OUT, "stage");

const HELP = `task screenshot — render the extension's pages against the fixture dataset.

Stages a copy of the pages that seeds tests/fixtures/dataset.mjs and mocks the
WebExtension APIs, serves it over localhost, and captures it with headless
Firefox.

Usage:
  task screenshot                  write both PNGs
  task screenshot -- popup         just the popup
  task screenshot -- dataset       just the dataset page
  task screenshot -- --full        capture whole pages instead of one window
  task screenshot -- --help        show this message

Firefox:
  Set FIREFOX_BIN to choose a binary. Without it the usual install locations
  are tried, then whatever firefox is on PATH.

Output:
  ./artifacts/screenshots/{popup,dataset}.png`;

/** The pages to shoot, and the window each is shot in. */
const TARGETS = {
  popup: { page: "src/popup.html", width: 420, height: 720 },
  dataset: { page: "src/options.html", width: 1280, height: 1440 },
};

/** What the staged pages load instead of their own module. */
const ENTRY_SCRIPTS = {
  "src/popup.html": "./popup.mjs",
  "src/options.html": "./options.mjs",
};

const MIME = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".mjs": "text/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

// A 1x1 transparent PNG, the body of the gate request.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}

const full = args.includes("--full");
const picked = args.filter((arg) => arg !== "--full");
const names = picked.length ? picked : Object.keys(TARGETS);
for (const name of names) {
  if (!TARGETS[name]) {
    console.error(`Unknown target "${name}". Try: ${Object.keys(TARGETS).join(", ")}`);
    process.exit(1);
  }
}

/**
 * @returns {string}
 */
function findFirefox() {
  const candidates = [
    process.env.FIREFOX_BIN,
    "/Applications/Firefox.app/Contents/MacOS/firefox",
    "/Applications/Firefox Nightly.app/Contents/MacOS/firefox",
    "/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox",
    "/usr/bin/firefox",
    "/usr/local/bin/firefox",
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  if (process.env.FIREFOX_BIN) {
    console.error(`FIREFOX_BIN is set to "${process.env.FIREFOX_BIN}", which does not exist.`);
    process.exit(1);
  }
  return "firefox";
}

/** Copy the pages, their fixture and the harness, keeping the repo's layout so
 * that every relative import still resolves. */
function stage() {
  rmSync(STAGE, { recursive: true, force: true });
  mkdirSync(STAGE, { recursive: true });
  // vendor/zipjs is a static import of zip-dataset.mjs, which the dataset page
  // pulls in for its export button.
  for (const dir of ["src", "assets", "vendor/zipjs", "tests/fixtures", "tools/screenshot"]) {
    cpSync(join(ROOT, dir), join(STAGE, dir), { recursive: true });
  }

  for (const [page, entry] of Object.entries(ENTRY_SCRIPTS)) {
    const path = join(STAGE, page);
    const html = readFileSync(path, "utf8");
    const tag = `<script type="module" src="${entry}"></script>`;
    if (!html.includes(tag)) {
      console.error(`${page} no longer loads ${entry}; update ENTRY_SCRIPTS.`);
      process.exit(1);
    }
    writeFileSync(
      path,
      html.replace(
        tag,
        '<script src="../tools/screenshot/bootstrap.js"></script>\n' +
          '    <script type="module" src="../tools/screenshot/harness.mjs"></script>'
      )
    );
  }
}

const RENDER_DEADLINE_MS = 30000;

/** The run in flight: the server answers its gate, the page reports its errors. */
let current = { release: () => {}, error: "", ready: false };

/**
 * The gate is released regardless once this expires, so a page that explodes
 * before it can report anything fails instead of hanging until Firefox gives up.
 */
function startDeadline() {
  const timer = setTimeout(() => current.release(), RENDER_DEADLINE_MS);
  timer.unref();
  return timer;
}

function serve() {
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");

    if (url.pathname === "/__gate.png") {
      const deadline = startDeadline();
      let released = false;
      current.release = () => {
        if (released) {
          return;
        }
        released = true;
        clearTimeout(deadline);
        response.writeHead(200, { "content-type": "image/png" });
        response.end(PIXEL);
      };
      return;
    }

    if (url.pathname === "/__ready") {
      current.error = url.searchParams.get("error") || "";
      current.ready = true;
      response.writeHead(204).end();
      current.release();
      return;
    }

    const path = join(STAGE, url.pathname);
    if (!path.startsWith(STAGE) || !existsSync(path)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "content-type": MIME[extname(path)] || "application/octet-stream",
    });
    response.end(readFileSync(path));
  });

  return new Promise((ready) => {
    server.listen(0, "127.0.0.1", () => ready(server));
  });
}

/**
 * @param {string} firefox
 * @param {number} port
 * @param {string} name
 * @returns {Promise<string>} The PNG's path.
 */
async function shoot(firefox, port, name) {
  const { page, width, height } = TARGETS[name];
  const shot = join(OUT, `${name}.png`);
  rmSync(shot, { force: true });
  current = { release: () => {}, error: "", ready: false };

  const profile = mkdtempSync(join(tmpdir(), `needle-shot-${name}-`));
  const exit = await new Promise((done) => {
    // Async spawn, not spawnSync: a blocked event loop cannot answer the page's
    // own requests, and Firefox dies waiting for them.
    const child = spawn(
      firefox,
      [
        "--headless",
        "--no-remote",
        "--profile",
        profile,
        // Firefox captures the window; dropping the height captures the whole
        // page instead, which is how --full works.
        full ? `--window-size=${width}` : `--window-size=${width},${height}`,
        "--screenshot",
        shot,
        `http://127.0.0.1:${port}/${page}?shot=${name}`,
      ],
      // The dataset page prints capture dates with toLocaleDateString.
      { stdio: "ignore", timeout: 120000, env: { ...process.env, TZ: "UTC" } }
    );
    child.on("exit", (code) => done(code));
    child.on("error", (error) => {
      console.error(`Could not run ${firefox}: ${error.message}`);
      process.exit(1);
    });
  });
  rmSync(profile, { recursive: true, force: true });

  if (exit !== 0 || !existsSync(shot)) {
    throw new Error(`Firefox exited with ${exit} without writing ${name}.png`);
  }
  if (current.error) {
    throw new Error(`${name}: ${current.error}`);
  }
  // Nothing in the page can be trusted to report its own failure: a module that
  // throws while being evaluated never runs a line of its own.
  if (!current.ready) {
    throw new Error(`${name}: the page never reported that it had rendered`);
  }
  return shot;
}

mkdirSync(OUT, { recursive: true });
stage();
const server = await serve();
const { port } = server.address();
const firefox = findFirefox();

let failed = false;
for (const name of names) {
  try {
    const shot = await shoot(firefox, port, name);
    console.log("./" + relative(ROOT, shot));
  } catch (error) {
    failed = true;
    console.error(error.message);
  }
}
server.close();
process.exit(failed ? 1 : 0);
