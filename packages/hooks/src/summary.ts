const MAX = 200;

/** Plain text: drop code blocks, markdown markup and link targets. */
function plain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~]{1,3}([^*_~\n]+)[*_~]{1,3}/g, '$1')
    .replace(/\|/g, ' ');
}

const clip = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > MAX ? `${t.slice(0, MAX - 1).trimEnd()}…` : t;
};

/**
 * One line saying what Claude left you with, from its final message: the last
 * question it asked, or else its opening sentence. Null for an empty message.
 */
export function summarizeTurn(message: string | undefined | null): string | null {
  if (!message?.trim()) return null;
  const text = plain(message);
  // Sentences end at . ! ? followed by a space (not inside file.ts or 1.5), or at a line break.
  const sentences = text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?]["')\]]*)\s+/))
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
  if (!sentences.length) return null;
  const question = [...sentences].reverse().find((s) => /\?["')\]]*$/.test(s));
  if (question) return `Asks: ${clip(question)}`;
  return `Done: ${clip(sentences[0]!.replace(/[:.]$/, ''))}`;
}
