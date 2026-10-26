/**
 * Normalize a git remote URL to `host/owner/repo` so ssh and https forms of
 * the same repo map to one project.
 *   git@github.com:fsaint/spine.git      -> github.com/fsaint/spine
 *   https://github.com/fsaint/spine.git  -> github.com/fsaint/spine
 *   ssh://git@github.com:22/fsaint/spine -> github.com/fsaint/spine
 */
export function normalizeRemote(remote: string | null | undefined): string | null {
  if (!remote) return null;
  let r = remote.trim();
  if (!r) return null;
  // scp-like syntax: user@host:path
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(r);
  if (scp && !/^[a-z]+:\/\//i.test(r)) {
    r = `${scp[1]}/${scp[2]}`;
  } else {
    try {
      const u = new URL(r);
      r = `${u.hostname}${u.pathname}`;
    } catch {
      // leave as-is; local paths etc.
    }
  }
  r = r.replace(/\.git$/, '').replace(/\/+$/, '');
  return r.toLowerCase();
}

/** Project key: normalized remote when there is one, else host:path. */
export function projectKey(opts: {
  host: string;
  cwd: string;
  git_remote?: string | null;
  git_toplevel?: string | null;
}): string {
  return normalizeRemote(opts.git_remote) ?? `${opts.host}:${opts.git_toplevel || opts.cwd}`;
}

export function projectDisplayName(key: string): string {
  const parts = key.split(/[/:]/).filter(Boolean);
  return parts[parts.length - 1] ?? key;
}
