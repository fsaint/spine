/**
 * Claude Code's /color names as the iTerm2 tab shows them: the same RGB as
 * TAB_RGB in plugin/hooks/tabcolor.ts, so a project's tabs and its color on the
 * dashboards match. Inlined into the pages' scripts as `TAB_HEX`.
 */
export const TAB_HEX: Readonly<Record<string, string>> = {
  red: '#dc322f',
  blue: '#268bd2',
  green: '#40a02b',
  yellow: '#dfb400',
  purple: '#8839ef',
  orange: '#fe640b',
  pink: '#ea76cb',
  cyan: '#179299',
};

/** The script line both pages start with: the table, and the color of a project id. */
export const COLOR_JS = `const TAB_HEX = ${JSON.stringify(TAB_HEX)};
function projColor(pid) {
  const p = state && state.projects.find((x) => x.id === pid);
  return (p && p.color && TAB_HEX[p.color]) || null;
}`;
