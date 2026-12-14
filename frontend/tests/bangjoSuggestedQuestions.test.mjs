import test from "node:test";
import assert from "node:assert/strict";
import { suggestedQuestions } from "../src/utils/bangjoSuggestedQuestions.ts";

test("always includes one meta question first", () => {
    const questions = suggestedQuestions({ target: null });
    assert.equal(questions.length, 2);
    assert.match(questions[0], /ecotraffic/i);
});

test("selection question follows the selected object", () => {
    const questions = suggestedQuestions({ target: "segment" });
    assert.match(questions[1], /koridor ini/i);
});

test("falls back to a generic data question without a selection", () => {
    const questions = suggestedQuestions({ target: null });
    assert.match(questions[1], /emisinya paling tinggi/i);
});
