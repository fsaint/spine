import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface SpineConfig {
  url: string;
  token: string | null;
}

export const CONFIG_DIR = process.env.SPINE_CONFIG_DIR || join(homedir(), '.config', 'spine');

/** Env wins over ~/.config/spine/config.json; default is a local server. */
export function loadConfig(): SpineConfig {
  let file: Partial<SpineConfig> = {};
  try {
    file = JSON.parse(readFileSync(join(CONFIG_DIR, 'config.json'), 'utf8'));
  } catch {
    // no config file
  }
  return {
    url: (process.env.SPINE_URL || file.url || 'http://localhost:7700').replace(/\/+$/, ''),
    token: process.env.SPINE_TOKEN || file.token || null,
  };
}
