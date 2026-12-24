/**
 * Every prompt the app sends lives in this folder as a named, versioned
 * template. The version string is stored on whatever the model generates.
 */
export { extractPrompt } from "./extract";
export { refineContextPrompt } from "./refineContext";
export { authorPrompt, repairPrompt } from "./author";
export { verifyPrompt, judgePrompt } from "./verify";
export { tutorPrompt, summaryPrompt, VERDICT_TOOL } from "./tutor";
export { teachPrompt, teachChatPrompt } from "./teach";
export { classMatchPrompt, changesPrompt } from "./changes";
