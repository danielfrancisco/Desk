import test from "node:test";
import assert from "node:assert/strict";
import { dict } from "../../client/src/i18n.js";
import { toolDefinitions } from "../src/ai/tools.js";
import { stripAssistantEmojis } from "../src/ai/text.js";

test("every assistant tool has English and Spanish action labels", () => {
  for (const tool of toolDefinitions) {
    const key = `assistant_tool_${tool.name}`;
    assert.ok(dict.en[key], `missing English translation for ${tool.name}`);
    assert.ok(dict.es[key], `missing Spanish translation for ${tool.name}`);
  }
});

test("assistant output removes emoji and emoji-style symbols", () => {
  assert.equal(
    stripAssistantEmojis("Done 😀 ✅ ✓ ✦ 🇪🇨"),
    "Done     "
  );
  assert.equal(stripAssistantEmojis("Plain academic text."), "Plain academic text.");
});
