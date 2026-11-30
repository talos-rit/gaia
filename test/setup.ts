import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Must run before anything imports src/core/config.ts, which reads this once.
process.env.GAIA_CONFIG_DIR = mkdtempSync(join(tmpdir(), "gaia-test-"));
