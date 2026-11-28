/**
 * Cards in shop words (plan row P0-3, the owner 11-21: two cards that day read as gibberish to him).
 *
 * The owner reads a card on his phone between jobs. A PR number, a commit id, a file path or a word the
 * team invented for its own plumbing (dispatcher, lane, seam, gate) tells him nothing and makes him
 * ask what it means. card.mjs refuses such a card and names every word that has to go, so the filer
 * rewrites it once instead of guessing.
 *
 * What is NOT refused:
 *   - a link (https://...): he can tap it;
 *   - a line that is a command for his PowerShell (cd, node, npm, git, $env:, .\...): commands need paths;
 *   - a plain folder like H:\dev\LienCAM: it is his own computer;
 *   - a bare settings file name like settings.json: he opens it himself (11-21 card on the permission warning).
 * The PR or work order a card is about goes in the card's WO slot (shown in its header), not the body.
 */

// A word the team made up for its own process. Each says what to write instead.
const INTERNAL = [
  [/\bdispatch(?:er|ers)?\b/i, 'the system / the team'],
  [/\blanes?\b/i, 'the person or job doing the work, e.g. "the cloud team"'],
  [/\bseams?\b/i, 'what the cut does there, e.g. "where one pass hands over to the next"'],
  [/\bgat(?:e|es|ed|ing)\b/i, 'the check by what it checks, e.g. "the screen-size check"'],
  [/\bmerge-batch\b/i, '"landing" or "putting it into the app"'],
  [/\bworktrees?\b/i, '"a copy of the program"'],
  [/\bWO-\d[\w-]*/i, 'what the work does; put the order id in the WO slot'],
];

// A line the owner pastes into PowerShell. Paths and ids on it are needed, so it is not checked.
const COMMAND_LINE = /^\s*(?:\$env:|cd\s|node\s|npm\s|npx\s|git\s|powershell|pwsh|\.\\|&\s|(?:Set|Get|Start|Stop|Copy|Remove|Move|New|Test)-[A-Z])/i;
const URL = /\bhttps?:\/\/\S+/gi;
const PR_NUMBER = /(?:^|[^\w&/])(#\d{2,})\b|\b(PR\s?#?\d{2,})\b/gi;
const COMMIT = /\b[0-9a-f]{7,40}\b/gi;
const CODE_EXT = 'mjs|cjs|js|jsx|ts|tsx|mts|json|jsonl|md|css|html|py|ps1|sh|ya?ml|patch|log|png|jpe?g';
const PATH = new RegExp(String.raw`(?:^|[\s("'\x60])((?:\.{0,2}[\\/])?(?:src|tools|docs|queue|tests?|scripts|public|\.planning|\.claude|\.github|node_modules)[\\/][^\s"'\x60),;]*|[\w.-]+(?:[\\/][\w.-]+)+\.(?:${CODE_EXT})|[\w-]+(?:\.[\w-]+)*\.(?:${CODE_EXT}))(?=$|[\s"'\x60),;:!?]|\.(?:\s|$))`, 'gi');

/** True for a hex run that is a commit id rather than a word or a number: it has both a digit and a letter a-f. */
const looksLikeCommit = (s) => /\d/.test(s) && /[a-f]/i.test(s);

/**
 * Every word on a card that is not shop words, as [{ word, why, instead }], in reading order and without repeats.
 * `parts` is any mix of the card's strings (title, body, options).
 */
export function shopWordProblems(...parts) {
  const found = [];
  const seen = new Set();
  const add = (word, why, instead) => {
    const key = `${why}:${word.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ word, why, instead });
  };
  for (const part of parts.flat()) {
    for (const raw of String(part ?? '').split(/\r?\n/)) {
      if (COMMAND_LINE.test(raw)) continue;
      const line = raw.replace(URL, ' ');
      for (const m of line.matchAll(PR_NUMBER)) add((m[1] || m[2]).trim(), 'PR number', 'say what the change does; put the PR in the WO slot');
      for (const m of line.matchAll(COMMIT)) if (looksLikeCommit(m[0])) add(m[0], 'commit id', 'say which version in words, e.g. "the build from this morning"');
      for (const m of line.matchAll(PATH)) {
        const path = m[1].replace(/[.:!?]+$/, '');
        // A bare settings file name (settings.json, config.yml) is something the owner opens himself; it may be the subject.
        if (!/[\\/]/.test(path) && /\.(?:json|ya?ml)$/i.test(path)) continue;
        add(path, 'file path', 'name the screen, button or part the owner sees');
      }
      for (const [re, instead] of INTERNAL) {
        const m = re.exec(line);
        if (m) add(m[0], 'internal name', instead);
      }
    }
  }
  return found;
}

/**
 * Team-written text (a PR title, a plan row) for a card that a tool files by itself: the text when it passes, else
 * the plain fallback. A tool's refused card is never retried, so generated cards must always pass.
 */
export const shopText = (text, fallback) => (shopWordProblems(text).length ? fallback : text);

/** The refusal card.mjs prints: one line per word, so the filer fixes all of them in one go. */
export function shopWordsRefusal(problems) {
  return [
    `REFUSED: this card is not in shop words (owner 11-21: cards with PR numbers, commit ids, file paths and team words read as gibberish). Rewrite these ${problems.length} and file it again:`,
    ...problems.map((p) => `  "${p.word}" (${p.why}): ${p.instead}`),
    'Links (https://...) and PowerShell command lines are fine. The PR or work order goes in the WO slot, which the card shows in its header.',
  ].join('\n');
}
