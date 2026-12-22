// @ts-check

/**
 * The kinds of fact a needle can be, mirroring INFO_TYPES in the evals repo
 * (`datasets/page_qa/synthesize_wiki_qa.py`). The report slices accuracy by
 * this, so a hand-built dataset that fills it in can be compared against the
 * synthesized ones along the same axis.
 */
export const INFO_TYPES = {
  number: "a specific number, statistic, measurement, or percentage",
  date: "a specific date, year, or time period",
  named_entity:
    "the name, title, or role of a specific person, place, or organization",
  relationship: "how two things mentioned on the page relate to each other",
  obscure_detail: "a minor detail mentioned only once and easy to skim past",
  list_item: "one specific item buried in a list or enumeration",
  quote: "a direct quotation or exact wording attributed to someone",
};

/** @type {string[]} */
export const INFO_TYPE_KEYS = Object.keys(INFO_TYPES);
