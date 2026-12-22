/**
 * @jest-environment jsdom
 */
import {
  MARKER_ATTRIBUTE,
  computeSelector,
  describeElementText,
  describeTarget,
  findBlockAncestor,
  findTargetInHtml,
  makeMarkerToken,
  normalizeText,
  stripMarker,
  verifyTarget,
} from "../src/selector.mjs";

/**
 * @param {string} html
 * @returns {Document}
 */
function parse(html) {
  return new DOMParser().parseFromString(html, "text/html");
}

/**
 * Query an element that the test requires to exist.
 * @param {Document} doc
 * @param {string} selector
 * @returns {Element}
 */
function query(doc, selector) {
  const element = doc.querySelector(selector);
  if (!element) {
    throw new Error(`No element matched ${selector}`);
  }
  return element;
}

/**
 * @param {Document} doc
 * @param {string} selector
 * @param {number} index
 * @returns {Element}
 */
function queryAt(doc, selector, index) {
  const element = doc.querySelectorAll(selector)[index];
  if (!element) {
    throw new Error(`No element at ${selector}[${index}]`);
  }
  return element;
}

/**
 * @param {string | null} selector
 * @returns {string}
 */
function requireSelector(selector) {
  if (!selector) {
    throw new Error("Expected a selector to be computed");
  }
  return selector;
}

/**
 * @param {Element | null} element
 * @returns {Element}
 */
function requireElement(element) {
  if (!element) {
    throw new Error("Expected an element");
  }
  return element;
}

describe("computeSelector", () => {
  it("builds a path that resolves back to the same element", () => {
    const doc = parse(`
      <main>
        <p>first</p>
        <p>second</p>
        <p>third</p>
      </main>
    `);
    const target = queryAt(doc, "p", 1);

    const selector = requireSelector(computeSelector(target));

    expect(selector).toBe("html > body > main > p:nth-of-type(2)");
    expect(doc.querySelector(selector)).toBe(target);
  });

  it("omits nth-of-type when a tag is the only one of its kind", () => {
    const doc = parse("<main><article><h1>Title</h1></article></main>");

    expect(computeSelector(query(doc, "h1"))).toBe(
      "html > body > main > article > h1"
    );
  });

  it("prefers a unique id, which survives siblings moving around", () => {
    const doc = parse(`
      <div><span>a</span></div>
      <div><span id="answer">b</span></div>
    `);
    const target = query(doc, "#answer");

    expect(computeSelector(target)).toBe("#answer");
    expect(doc.querySelector("#answer")).toBe(target);
  });

  it("falls back to a path when an id is duplicated", () => {
    const doc = parse(`<p id="dup">one</p><p id="dup">two</p>`);
    const target = queryAt(doc, "p", 1);

    const selector = requireSelector(computeSelector(target));

    expect(selector).toBe("html > body > p:nth-of-type(2)");
    expect(doc.querySelector(selector)).toBe(target);
  });

  it("escapes ids that are not bare identifiers", () => {
    const doc = parse(`<p id="a.b:c">needle</p>`);
    const target = query(doc, "p");

    const selector = requireSelector(computeSelector(target));

    expect(doc.querySelector(selector)).toBe(target);
  });

  it("counts nth-of-type among same-tag siblings only", () => {
    const doc = parse(`
      <section>
        <h2>heading</h2>
        <p>first</p>
        <div>unrelated</div>
        <p>second</p>
      </section>
    `);
    const target = queryAt(doc, "p", 1);

    const selector = requireSelector(computeSelector(target));

    expect(selector).toBe("html > body > section > p:nth-of-type(2)");
    expect(doc.querySelector(selector)).toBe(target);
  });
});

describe("describeElementText", () => {
  it("reads the text of a text element", () => {
    const doc = parse("<p>  The wavelength  was\n 2.5 pm. </p>");

    expect(describeElementText(query(doc, "p"))).toBe("The wavelength was 2.5 pm.");
  });

  it("falls back to alt text for an image, which has no text of its own", () => {
    const doc = parse(`<img src="chart.png" alt="Revenue by quarter">`);

    expect(describeElementText(query(doc, "img"))).toBe("Revenue by quarter");
  });

  it("falls back to the value of a form field", () => {
    const doc = parse(`<input type="text" value="Portland, OR">`);

    expect(describeElementText(query(doc, "input"))).toBe("Portland, OR");
  });

  it("returns empty string when there is nothing to describe", () => {
    const doc = parse("<canvas></canvas>");

    expect(describeElementText(query(doc, "canvas"))).toBe("");
  });
});

describe("normalizeText", () => {
  it("truncates very long passages", () => {
    const text = normalizeText("x".repeat(5000));

    expect(text).toHaveLength(1201);
    expect(text.endsWith("…")).toBe(true);
  });

  it("handles null and undefined", () => {
    expect(normalizeText(null)).toBe("");
    expect(normalizeText(undefined)).toBe("");
  });
});

describe("findBlockAncestor", () => {
  it("walks out of inline markup to the containing passage", () => {
    const doc = parse(
      "<article><p>The beam was <em><b>2.5 pm</b></em> wide.</p></article>"
    );
    const inline = query(doc, "b");

    const block = findBlockAncestor(inline);

    expect(block?.localName).toBe("p");
    expect(describeElementText(requireElement(block))).toBe(
      "The beam was 2.5 pm wide."
    );
  });

  it("starts from the parent when handed a text node", () => {
    const doc = parse("<p>just text</p>");
    const textNode = query(doc, "p").firstChild;

    expect(findBlockAncestor(textNode)?.localName).toBe("p");
  });

  it("treats a table cell as its own passage", () => {
    const doc = parse("<table><tr><td>Oregon</td><td>Salem</td></tr></table>");
    const cell = queryAt(doc, "td", 1);

    expect(findBlockAncestor(cell)?.localName).toBe("td");
  });
});

describe("findTargetInHtml", () => {
  it("locates the marked element and describes it", () => {
    const token = makeMarkerToken();
    const html = `<html><body><main><p>one</p><p ${MARKER_ATTRIBUTE}="${token}">2.5 pm</p></main></body></html>`;

    const target = findTargetInHtml(html, token);

    expect(target).toEqual({
      selector: "html > body > main > p:nth-of-type(2)",
      tag: "p",
      text: "2.5 pm",
    });
  });

  it("computes a selector valid against the saved html, not the live page", () => {
    // The live page had an iframe before the answer; SingleFile removed it,
    // shifting every sibling after it. A selector taken from the live DOM
    // would now point one element too far along.
    const token = makeMarkerToken();
    const live = parse(
      `<main><iframe></iframe><p>intro</p><p>2.5 pm</p></main>`
    );
    const liveTarget = queryAt(live, "p", 1);
    const liveSelector = computeSelector(liveTarget);

    const saved = `<html><body><main><p>intro</p><p ${MARKER_ATTRIBUTE}="${token}">2.5 pm</p></main></body></html>`;
    const target = findTargetInHtml(saved, token);

    expect(liveSelector).toBe("html > body > main > p:nth-of-type(2)");
    expect(target?.selector).toBe("html > body > main > p:nth-of-type(2)");
    // Both read the same here only because the iframe is not a <p>. The point
    // is that the recorded selector is verified against the saved document.
    expect(query(parse(saved), requireSelector(target?.selector ?? null)).textContent).toBe(
      "2.5 pm"
    );
  });

  it("returns null when the element did not survive capture", () => {
    const html = "<html><body><p>nothing marked here</p></body></html>";

    expect(findTargetInHtml(html, makeMarkerToken())).toBeNull();
  });

  it("describes the element without its marker attribute", () => {
    const token = makeMarkerToken();
    const html = `<html><body><img ${MARKER_ATTRIBUTE}="${token}" src="c.png" alt="A chart"></body></html>`;

    const target = findTargetInHtml(html, token);

    expect(target).toEqual({
      selector: "html > body > img",
      tag: "img",
      text: "A chart",
    });
  });
});

describe("stripMarker", () => {
  it("removes the marker and the whitespace that preceded it", () => {
    const token = "nhabc123";
    const html = `<p class="x" ${MARKER_ATTRIBUTE}="${token}">answer</p>`;

    expect(stripMarker(html, token)).toBe(`<p class="x">answer</p>`);
  });

  it("removes a single-quoted marker too", () => {
    const token = "nhabc123";
    const html = `<p ${MARKER_ATTRIBUTE}='${token}'>answer</p>`;

    expect(stripMarker(html, token)).toBe("<p>answer</p>");
  });

  it("leaves markers from other captures alone", () => {
    const html = `<p ${MARKER_ATTRIBUTE}="other">a</p>`;

    expect(stripMarker(html, "nhmine")).toBe(html);
  });

  it("leaves the rest of the document byte-identical", () => {
    const token = "nhabc123";
    const body = `<div id="x"><span>  spaced  </span><!-- note --></div>`;
    const html = `<p ${MARKER_ATTRIBUTE}="${token}">a</p>${body}`;

    expect(stripMarker(html, token)).toBe(`<p>a</p>${body}`);
  });
});

describe("describeTarget", () => {
  it("returns null when no selector can be verified", () => {
    const orphan = parse("<p></p>").createElement("p");

    expect(describeTarget(orphan)).toBeNull();
  });
});

describe("verifyTarget", () => {
  const saved = "<html><body><main><p>intro</p><p>2.5 pm</p></main></body></html>";

  it("keeps a selector that still holds in the stored haystack", () => {
    const target = {
      selector: "html > body > main > p:nth-of-type(2)",
      tag: "p",
      text: "2.5 pm",
    };

    expect(verifyTarget(saved, target)).toEqual(target);
  });

  it("drops a selector that points at nothing there", () => {
    expect(
      verifyTarget(saved, {
        selector: "html > body > main > p:nth-of-type(7)",
        tag: "p",
        text: "2.5 pm",
      })
    ).toBeNull();
  });

  it("drops a selector that now lands on different text", () => {
    // The live page changed since capture, so the same path in the stored
    // snapshot holds the intro rather than the answer.
    expect(
      verifyTarget(saved, {
        selector: "html > body > main > p:nth-of-type(1)",
        tag: "p",
        text: "2.5 pm",
      })
    ).toBeNull();
  });

  it("drops a selector that lands on a different kind of element", () => {
    expect(
      verifyTarget(saved, {
        selector: "html > body > main",
        tag: "p",
        text: "",
      })
    ).toBeNull();
  });

  it("returns null rather than throwing on malformed input", () => {
    expect(verifyTarget(undefined, { selector: "p", tag: "p", text: "" })).toBeNull();
    expect(verifyTarget(saved, null)).toBeNull();
    expect(verifyTarget(saved, { selector: "", tag: "p", text: "" })).toBeNull();
    expect(
      verifyTarget(saved, { selector: "p:::bad", tag: "p", text: "" })
    ).toBeNull();
  });

  it("re-reads the text from the stored html when none was recorded", () => {
    const verified = verifyTarget(saved, {
      selector: "html > body > main > p:nth-of-type(2)",
      tag: "p",
      text: "",
    });

    expect(verified).toEqual({
      selector: "html > body > main > p:nth-of-type(2)",
      tag: "p",
      text: "2.5 pm",
    });
  });
});
