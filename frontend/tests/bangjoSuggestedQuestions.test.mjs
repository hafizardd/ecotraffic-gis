import test from "node:test";
import assert from "node:assert/strict";
import { chat } from "../src/i18n/chat.ts";
import {
  QUICK_QUESTION_KEYS,
  SUGGESTED_QUESTION_KEYS,
  questionTexts,
} from "../src/utils/bangjoSuggestedQuestions.ts";

test("question keys resolve to non-empty copy in both languages", () => {
  const allKeys = [...QUICK_QUESTION_KEYS, ...SUGGESTED_QUESTION_KEYS];
  assert.equal(new Set(allKeys).size, allKeys.length);
  for (const lang of ["id", "en"]) {
    const dictionary = chat[lang];
    const texts = questionTexts(allKeys, (key) => dictionary[key]);
    assert.equal(texts.length, 6);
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
      [...QUICK_QUESTION_KEYS, ...SUGGESTED_QUESTION_KEYS],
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
  assert.match(chat.id["chat.questions.peakHour"], /jam berapa paling padat/i);
  assert.match(chat.en["chat.questions.about"], /ecotraffic/i);
});

test("the localized question text is what gets sent to the backend", () => {
  const idTexts = questionTexts(QUICK_QUESTION_KEYS, (key) => chat.id[key]);
  const enTexts = questionTexts(QUICK_QUESTION_KEYS, (key) => chat.en[key]);
  assert.deepEqual(idTexts, [
    chat.id["chat.questions.peakHour"],
    chat.id["chat.questions.motorcycles"],
    chat.id["chat.questions.morningEmissions"],
  ]);
  assert.deepEqual(enTexts, [
    chat.en["chat.questions.peakHour"],
    chat.en["chat.questions.motorcycles"],
    chat.en["chat.questions.morningEmissions"],
  ]);
  assert.notDeepEqual(idTexts, enTexts);
});
