/**
 * Loads the experimental materials and builds the trial sequence.
 *
 * Files (see materials/README.md for the column spec):
 *   materials/lists/list_NN.csv   critical items, one list per participant group
 *   materials/fillers.csv         filler sentences shown to everyone
 *   materials/practice.csv        practice sentences shown before the main trials
 *
 * All CSVs are bundled into the app at build time by csv-loader (see vue.config.js).
 */
import _ from "lodash";
import config from "./config";
import fillerRows from "../materials/fillers.csv";
import practiceRows from "../materials/practice.csv";

// Bundle every materials/lists/list_NN.csv. The list is chosen at runtime (see chooseListId).
const listContext = require.context("../materials/lists", false, /^\.\/list_\d+\.csv$/);
const lists = {};
listContext.keys().forEach((key) => {
  const id = Number(key.match(/list_(\d+)\.csv$/)[1]);
  lists[id] = listContext(key);
});

/** Sorted numeric IDs of all available lists. */
export const listIds = Object.keys(lists)
  .map(Number)
  .sort((a, b) => a - b);

/**
 * Pick the list for this participant: ?LIST_ID=N in the URL wins; otherwise
 * config.defaultList ("random" or a list number).
 */
export function chooseListId() {
  if (listIds.length === 0) {
    throw new Error("No lists found in materials/lists/. Run scripts/make_lists.py first.");
  }
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("LIST_ID");
  if (requested !== null) {
    const id = Number(requested);
    if (lists[id]) return id;
    console.warn(`[MoTR] LIST_ID=${requested} does not exist; falling back to default.`);
  }
  if (config.defaultList === "random") return _.sample(listIds);
  return lists[config.defaultList] ? Number(config.defaultList) : listIds[0];
}

function isBlank(value) {
  return value === undefined || value === null || String(value).trim() === "";
}

/** Convert a CSV row into the trial object consumed by <MotrTrial>. */
function toTrial(row, phase, sentenceType) {
  return {
    item_id: String(row.item_id),
    condition_id: String(row.condition_id),
    text: String(row.text).trim(),
    audio_file: row.audio_file,
    phase, // "practice" | "main"
    sentenceType, //practice vs filler vs exp type of sentence
    row, // the full original CSV row, in case you need extra columns
    
  };
}

/** Practice trials, in file order. */
export function buildPracticeTrials() {
  return practiceRows
    .slice(0, config.nPractice)
    .map((r) => toTrial(r, "practice", "practice"));
}

// Shuffle experimental items without repeating consecutive conditions
function shuffleWithConditionConstraint(items) {
  if (items.length === 0) return [];

  // Group experimental items by condition
  const groups = _.groupBy(items, "condition_id");

  // Shuffle items within each condition
  Object.keys(groups).forEach((condition) => {
    groups[condition] = _.shuffle(groups[condition]);
  });

  // Check whether a valid arrangement is possible
  const largestGroup = Math.max(
    ...Object.values(groups).map((rows) => rows.length)
  );

  if (largestGroup > Math.ceil(items.length / 2)) {
    throw new Error(
      "Impossible to arrange experimental trials without repeating a condition."
    );
  }

  const result = [];
  let previousCondition = null;

  while (result.length < items.length) {

    // Exclude the previous experimental condition
    const candidates = Object.keys(groups).filter(
      (condition) =>
        groups[condition].length > 0 &&
        condition !== previousCondition
    );

    if (candidates.length === 0) {
      throw new Error(
        "Could not arrange without repeating a condition."
      );
    }

    // Prioritize conditions with the most remaining items
    const largestRemaining = Math.max(
      ...candidates.map((condition) => groups[condition].length)
    );

    const largestCandidates = candidates.filter(
      (condition) =>
        groups[condition].length === largestRemaining
    );

    // Randomly choose among equally sized conditions
    const chosenCondition = _.sample(largestCandidates);

    result.push(groups[chosenCondition].pop());

    previousCondition = chosenCondition;
  }

  return result;
}

// Randomly insert fillers while preserving experimental order
function interleaveFillers(items, fillers) {
  const result = [...items];
  const shuffledFillers = _.shuffle(fillers);

  shuffledFillers.forEach((filler) => {
    const randomIndex = Math.floor(
      Math.random() * (result.length + 1)
    );

    result.splice(randomIndex, 0, filler);
  });

  return result;
}

/**
 * Main trials for a list: leading fillers first (unshuffled), then the critical items
 * mixed with the remaining fillers (shuffled if config.shuffleTrials).
 */
export function buildMainTrials(listId) {

  // Load and label experimental items
  const items = lists[listId].map(
    (r) => toTrial(r, "main", "experimental")
  );

  // Randomly select and label fillers
  const fillers = _.shuffle(fillerRows)
    .slice(0, config.nFillers)
    .map((r) => toTrial(r, "main", "filler"));

  // Reserve leading fillers
  const leading = fillers.splice(0, config.nLeadingFillers);

  // Shuffle experimental items with condition constraint
  const shuffledItems = shuffleWithConditionConstraint(items);

  // Randomly interleave remaining fillers
  const rest = interleaveFillers(shuffledItems, fillers);

  // Combine leading fillers with remaining trials
  const mainTrials = leading.concat(rest);

  // Debugging information
  console.log("Selected list:", listId);
  console.log("Experimental items:", items.length);
  console.log("Fillers:", leading.length + fillers.length);
  console.log("Total main trials:", mainTrials.length);

  console.table(
    mainTrials.map((trial) => ({
      item_id: trial.item_id,
      condition_id: trial.condition_id,
      sentenceType: trial.sentenceType,
      text: trial.text
    }))
  );

  return mainTrials;
}
