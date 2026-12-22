// @ts-check
/**
 * @import {PageRecord, QuestionRecord} from "./@types"
 */
import { INFO_TYPES } from "./info-types.mjs";
import { isQuestionComplete } from "./dataset-db.mjs";

/**
 * @typedef {object} PagesProps
 * @property {(pageId: string) => Promise<{ html?: string } | undefined>} getSnapshot
 * @property {(pageId: string) => Promise<void>} onAddQuestion
 * @property {(questionId: string, updates: Partial<QuestionRecord>) => Promise<QuestionRecord>} onUpdateQuestion
 * @property {(question: QuestionRecord) => Promise<void>} onDeleteQuestion
 * @property {(page: PageRecord) => Promise<void>} onDeletePage
 * @property {(page: PageRecord) => Promise<void>} onRecapturePage
 * @property {(...args: any[]) => void} log
 */

const pageListEl = document.getElementById("page-list");
const emptyStateEl = document.getElementById("empty-state");

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Partial<HTMLElementTagNameMap[K]> & { class?: string }} [props]
 * @param {Array<Node | string>} [children]
 * @returns {HTMLElementTagNameMap[K]}
 */
function h(tag, props = {}, children = []) {
  const element = document.createElement(tag);
  const { class: className, ...rest } = props;
  if (className) {
    element.className = className;
  }
  Object.assign(element, rest);
  for (const child of children) {
    element.append(child);
  }
  return element;
}

/**
 * Render the list of captured pages and the needles hanging off each one.
 * @param {PageRecord[]} pages
 * @param {Map<string, QuestionRecord[]>} questionsByPage
 * @param {PagesProps} props
 */
export function renderPages(pages, questionsByPage, props) {
  if (!pageListEl || !emptyStateEl) {
    return;
  }
  pageListEl.innerHTML = "";
  emptyStateEl.hidden = pages.length > 0;

  for (const page of pages) {
    pageListEl.appendChild(
      renderPage(page, questionsByPage.get(page.id) || [], props)
    );
  }
}

/**
 * @param {PageRecord} page
 * @param {QuestionRecord[]} questions
 * @param {PagesProps} props
 * @returns {HTMLLIElement}
 */
function renderPage(page, questions, props) {
  const item = h("li", { class: "page-item" });

  const meta = h("div", { class: "page-meta" }, [
    h("p", { class: "page-title", textContent: page.title || page.url }),
    h("a", {
      class: "page-link",
      href: page.url,
      target: "_blank",
      rel: "noreferrer",
      textContent: page.url,
    }),
  ]);

  const incomplete = questions.filter(
    (question) => !isQuestionComplete(question)
  ).length;
  const summaryParts = [
    `${questions.length} needle${questions.length === 1 ? "" : "s"}`,
  ];
  if (incomplete) {
    summaryParts.push(`${incomplete} not ready`);
  }
  summaryParts.push(`captured ${formatDate(page.capturedAt)}`);
  meta.appendChild(
    h("p", { class: "page-summary", textContent: summaryParts.join(" · ") })
  );

  const snapshotHost = h("div", { class: "snapshot-host" });

  const viewBtn = h("button", {
    class: "ghost-btn",
    type: "button",
    textContent: "View snapshot",
  });
  viewBtn.addEventListener("click", async () => {
    const existing = snapshotHost.querySelector("iframe");
    if (existing) {
      existing.remove();
      viewBtn.textContent = "View snapshot";
      return;
    }
    try {
      const snapshot = await props.getSnapshot(page.id);
      if (!snapshot?.html) {
        viewBtn.textContent = "No snapshot";
        return;
      }
      const frame = h("iframe", { class: "snapshot-frame" });
      frame.srcdoc = snapshot.html;
      snapshotHost.appendChild(frame);
      viewBtn.textContent = "Hide snapshot";
    } catch (error) {
      props.log("Failed to load snapshot", error);
    }
  });

  const recaptureBtn = h("button", {
    class: "ghost-btn",
    type: "button",
    textContent: "Re-capture",
    title:
      "Replace the stored HTML with the live page. Questions already written against it stay, so check they still hold.",
  });
  recaptureBtn.addEventListener("click", () => void props.onRecapturePage(page));

  const deleteBtn = h("button", {
    class: "delete-btn",
    type: "button",
    textContent: "Delete page",
  });
  deleteBtn.addEventListener("click", () => void props.onDeletePage(page));

  const actions = h("div", { class: "page-actions" }, [
    viewBtn,
    recaptureBtn,
    deleteBtn,
  ]);

  item.appendChild(h("div", { class: "page-header" }, [meta, actions]));
  item.appendChild(snapshotHost);

  const needles = h("div", { class: "needles" });
  for (const question of questions) {
    needles.appendChild(renderQuestion(question, props));
  }
  item.appendChild(needles);

  const addBtn = h("button", {
    class: "link-btn",
    type: "button",
    textContent: "+ Add a question about this page",
  });
  addBtn.addEventListener("click", () => void props.onAddQuestion(page.id));
  item.appendChild(addBtn);

  return item;
}

/**
 * @param {QuestionRecord} question
 * @param {PagesProps} props
 * @returns {HTMLDivElement}
 */
function renderQuestion(question, props) {
  const row = h("div", { class: "needle" });
  const isYesNo = question.yesNoAnswers.length > 0;

  const warningEl = h("p", { class: "needle-warning" });
  row.appendChild(warningEl);

  /**
   * Edits land on blur, so the warning is updated in place rather than by
   * re-rendering the list — rebuilding it would collapse any snapshot the
   * editor has open and throw away their scroll position mid-pass.
   * @param {QuestionRecord} latest
   */
  const syncWarning = (latest) => {
    const complete = isQuestionComplete(latest);
    warningEl.hidden = complete;
    row.classList.toggle("incomplete", !complete);
    if (!complete) {
      warningEl.textContent = latest.question.trim()
        ? "Needs an answer — this row will be left out of the export."
        : "Needs a question — this row will be left out of the export.";
    }
  };
  syncWarning(question);

  /** @param {Partial<QuestionRecord>} updates */
  const update = (updates) => {
    props.onUpdateQuestion(question.id, updates).then(syncWarning, (error) => {
      props.log("Failed to update needle", error);
    });
  };

  const questionField = h("textarea", {
    class: "needle-question",
    rows: 2,
    value: question.question,
    placeholder: "What should the model be able to find here?",
  });
  questionField.addEventListener("change", () =>
    update({ question: questionField.value })
  );
  row.appendChild(labelled("Question", questionField));

  const answersHost = h("div", { class: "answers" });
  const yesNoToggle = h("input", { type: "checkbox", checked: isYesNo });

  const readAnswers = () =>
    Array.from(answersHost.querySelectorAll("input")).map(
      (input) => input.value
    );

  /** Route answers to the field the eval reads for this kind of question. */
  const commitAnswers = () => {
    const answers = readAnswers()
      .map((answer) => answer.trim())
      .filter(Boolean);
    update(
      yesNoToggle.checked
        ? { shortAnswers: [], yesNoAnswers: answers }
        : { shortAnswers: answers, yesNoAnswers: [] }
    );
  };

  /** @param {string[]} values */
  const renderAnswers = (values) => {
    answersHost.innerHTML = "";
    const list = values.length ? values : [""];
    list.forEach((value, index) => {
      const answerRow = h("div", { class: "answer-row" });
      const input = h("input", {
        type: "text",
        value,
        placeholder: index === 0 ? "The answer" : "Another accepted wording",
      });
      input.addEventListener("change", commitAnswers);
      answerRow.appendChild(input);

      if (list.length > 1) {
        const remove = h("button", {
          class: "icon-btn",
          type: "button",
          textContent: "×",
          title: "Remove this answer",
        });
        remove.addEventListener("click", () => {
          const next = readAnswers();
          next.splice(index, 1);
          renderAnswers(next);
          commitAnswers();
        });
        answerRow.appendChild(remove);
      }
      answersHost.appendChild(answerRow);
    });
  };

  renderAnswers(isYesNo ? question.yesNoAnswers : question.shortAnswers);

  const addAnswer = h("button", {
    class: "link-btn",
    type: "button",
    textContent: "+ Add another answer",
  });
  addAnswer.addEventListener("click", () => {
    renderAnswers([...readAnswers(), ""]);
    const inputs = answersHost.querySelectorAll("input");
    inputs[inputs.length - 1]?.focus();
  });

  const answersBlock = labelled("Answer", answersHost);
  answersBlock.appendChild(addAnswer);
  row.appendChild(answersBlock);

  const toggleLabel = h("label", { class: "checkbox-row" });
  toggleLabel.appendChild(yesNoToggle);
  toggleLabel.appendChild(document.createTextNode("Yes / no question"));
  yesNoToggle.addEventListener("change", commitAnswers);
  row.appendChild(toggleLabel);

  const evidenceField = h("textarea", {
    rows: 2,
    value: question.evidence,
    placeholder: "The passage on the page that supports the answer",
  });
  evidenceField.addEventListener("change", () =>
    update({ evidence: evidenceField.value })
  );
  row.appendChild(labelled("Evidence", evidenceField));

  const infoSelect = h("select", {});
  infoSelect.appendChild(h("option", { value: "", textContent: "—" }));
  for (const [key, description] of Object.entries(INFO_TYPES)) {
    infoSelect.appendChild(
      h("option", {
        value: key,
        textContent: key.replace(/_/g, " "),
        title: description,
      })
    );
  }
  infoSelect.value = question.infoType || "";
  infoSelect.addEventListener("change", () =>
    update({ infoType: infoSelect.value })
  );
  row.appendChild(labelled("Kind of fact", infoSelect));

  row.appendChild(renderTarget(question));

  const deleteBtn = h("button", {
    class: "delete-btn",
    type: "button",
    textContent: "Delete needle",
  });
  deleteBtn.addEventListener("click", () => void props.onDeleteQuestion(question));
  row.appendChild(h("div", { class: "needle-actions" }, [deleteBtn]));

  return row;
}

/**
 * Where the needle sits in the haystack. Read-only: it was verified against
 * the stored HTML when it was recorded, and hand-editing it would break that.
 * @param {QuestionRecord} question
 * @returns {HTMLElement}
 */
function renderTarget(question) {
  if (!question.target) {
    return h("p", {
      class: "needle-target muted",
      textContent: "No element recorded for this needle.",
    });
  }
  const { selector, tag } = question.target;
  return h("p", { class: "needle-target" }, [
    h("span", { class: "muted", textContent: `Element <${tag}> · ` }),
    h("code", { textContent: selector }),
  ]);
}

/**
 * @param {string} text
 * @param {HTMLElement} field
 * @returns {HTMLDivElement}
 */
function labelled(text, field) {
  const id = field.id || `field-${Math.random().toString(36).slice(2, 9)}`;
  field.id = id;
  const wrapper = h("div", { class: "field" });
  wrapper.appendChild(h("label", { htmlFor: id, textContent: text }));
  wrapper.appendChild(field);
  return wrapper;
}

/**
 * @param {string} iso
 * @returns {string}
 */
function formatDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString();
}
