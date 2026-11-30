import { expect, test } from "bun:test";
import { COMPONENTS } from "../src/core/config.ts";
import { componentHealth, hostHealth, PROBE_PATH, probeArgs, type ProbeData } from "../src/core/status.ts";
import { testConfig, testPi } from "./fixtures.ts";

// The probe normally runs on a Pi; here it runs on this machine, where nothing is deployed.
// That checks it runs at all, emits the shape Gaia expects, and that the health rules cope.
test("probe.py runs here and its output feeds the health rules", () => {
  const cfg = testConfig();
  const pi = testPi();
  const p = Bun.spawnSync(["python3", PROBE_PATH, JSON.stringify(probeArgs(cfg, pi, false))], { timeout: 60_000 });
  expect(p.stderr.toString()).toBe("");
  expect(p.exitCode).toBe(0);
  const data = JSON.parse(p.stdout.toString()) as ProbeData;
  expect(Object.keys(data)).toEqual(expect.arrayContaining(["t", "host", "units", "runtime", "devices", "stack", "operator", "vision"]));
  expect(data.devices.serial).toEqual({ path: "/dev/talos-bingo-serial", exists: false, target: null });
  expect(data.stack.deployed).toBe(false);

  const st = { reachable: true, data };
  expect(hostHealth(cfg, pi, st).level).toBeDefined();
  for (const svc of COMPONENTS) expect(["off", "bad", "unknown", "warn"]).toContain(componentHealth(cfg, pi, st, svc).level);
}, 90_000);
