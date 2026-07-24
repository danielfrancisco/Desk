// The assistant's written voice is intentionally plain. Strip emoji,
// emoji modifiers, presentation selectors, joiners, dingbats and flag
// indicators as a final guarantee even if the model ignores its style prompt.
const EMOJI_OR_SYMBOL =
  /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\u2600-\u27BF\uFE0F\u200D\u20E3]/gu;

export function stripAssistantEmojis(text) {
  return String(text || "").replace(EMOJI_OR_SYMBOL, "");
}
