import test from "node:test";
import assert from "node:assert/strict";
import { chat } from "../src/i18n/chat.ts";
import {
  SUGGESTED_QUESTION_KEYS,
  questionTexts,
} from "../src/utils/bangjoSuggestedQuestions.ts";

test("question keys resolve to non-empty copy in both languages", () => {
  const allKeys = SUGGESTED_QUESTION_KEYS;
  assert.equal(new Set(allKeys).size, allKeys.length);
  for (const lang of ["id", "en"]) {
    const dictionary = chat[lang];
    const texts = questionTexts(allKeys, (key) => dictionary[key]);
    assert.equal(texts.length, 3);
    for (const text of texts) {
      assert.equal(typeof text, "string");
      assert.ok(text.trim().length > 0);
      assert.notEqual(text, undefined);
    }
  }
});

test("questions are single-CCTV prompts with no corridor or intervention wording", () => {
  const forbidden = [
    "koridor",
    "corridor",
    "halte",
    "AHP",
    "prioritas intervensi",
  ];
  for (const lang of ["id", "en"]) {
    const copy = questionTexts(
      SUGGESTED_QUESTION_KEYS,
      (key) => chat[lang][key],
    ).join("\n");
    for (const term of forbidden) {
      assert.equal(
        copy.toLowerCase().includes(term.toLowerCase()),
        false,
        `${lang} prompt contains ${term}`,
      );
    }
  }
  assert.match(chat.en["chat.questions.about"], /ecotraffic/i);
});

test("the localized question text is what gets sent to the backend", () => {
  const idTexts = questionTexts(SUGGESTED_QUESTION_KEYS, (key) => chat.id[key]);
  const enTexts = questionTexts(SUGGESTED_QUESTION_KEYS, (key) => chat.en[key]);
  assert.deepEqual(idTexts, [
    chat.id["chat.questions.co2Trend"],
    chat.id["chat.questions.about"],
    chat.id["chat.questions.currentTraffic"],
  ]);
  assert.deepEqual(enTexts, [
    chat.en["chat.questions.co2Trend"],
    chat.en["chat.questions.about"],
    chat.en["chat.questions.currentTraffic"],
  ]);
  assert.notDeepEqual(idTexts, enTexts);
});
