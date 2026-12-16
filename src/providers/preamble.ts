/**
 * Prepended to every task so each CLI knows the computer tools exist and how
 * to use them well. Kept provider-neutral on purpose.
 */
export function withComputerPreamble(task: string, serverName: string): string {
  return [
    `You can see and control the user's computer through the "${serverName}" MCP tools`,
    `(screenshot, click, move, drag, scroll, type, key, open, wait).`,
    `Work in a loop: take a screenshot, decide one action, act, then screenshot again to check it worked.`,
    `Coordinates are pixels in the most recent screenshot. Prefer keyboard shortcuts when they are reliable.`,
    `Do not enter passwords, payment details or send messages unless the task explicitly says to.`,
    `Apps may change what you type (auto-capitalization, autocorrect, leftover state from before). Check the final screenshot`,
    `carefully, and never claim a result you can't see. If something doesn't match, say so.`,
    `When the task is done, reply with a one-paragraph summary of what you did.`,
    ``,
    `Task: ${task}`,
  ].join("\n");
}
