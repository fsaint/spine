import { configDefaults, defineConfig } from 'vitest/config';

// plugin/hooks holds the focus pane's hooks module; its tests run under `claude plugin test`, not vitest.
export default defineConfig({ test: { exclude: [...configDefaults.exclude, 'plugin/**'] } });
