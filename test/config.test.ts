import { beforeEach, describe, expect, test } from "bun:test";
import { copyFileSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import {
  CONFIG_FILE,
  LOCAL_CONFIG_FILE,
  ROOT,
  clearLocalSource,
  describeSource,
  loadConfig,
  localOverrideFor,
  piEntry,
  piIdTaken,
  removePi,
  removedSharedPis,
  resetPi,
  saveLocalSource,
  savePiEntry,
  section,
  sharedSource,
} from "../src/core/config.ts";
import { writeConfig } from "./fixtures.ts";

const localYaml = () => Bun.YAML.parse(readFileSync(LOCAL_CONFIG_FILE, "utf8")) as Record<string, any> | null;

beforeEach(() => writeConfig());

describe("the committed gaia.config.yaml", () => {
  test("loads without problems", () => {
    copyFileSync(resolve(ROOT, "gaia.config.yaml"), CONFIG_FILE);
    rmSync(LOCAL_CONFIG_FILE, { force: true });
    const cfg = loadConfig();
    expect(cfg.problems).toEqual([]);
    expect(cfg.pis.length).toBeGreaterThan(0);
  });
});

describe("loadConfig", () => {
  test("fills in defaults", () => {
    const cfg = loadConfig();
    expect(cfg.problems).toEqual([]);
    const bluey = cfg.pis.find((p) => p.id === "bluey")!;
    expect(bluey.user).toBe("pi");
    expect(bluey.runtime).toBe("system");
    expect(bluey.arm).toMatchObject({ operatorPort: 61616, visionPort: 5051, rtspPath: "bluey", homesOnStart: true, encoder: "hardware", telemetry: false });
    expect(cfg.components.mediamtx.source).toEqual({ mode: "builtin" });
    expect(cfg.components.operator.runTests).toBe(true);
  });

  test("local file merges field by field", () => {
    writeConfig(undefined, "pis:\n  bingo:\n    arm: { visionPort: 6000 }\n");
    const bingo = loadConfig().pis.find((p) => p.id === "bingo")!;
    expect(bingo.arm.visionPort).toBe(6000);
    expect(bingo.arm.operatorPort).toBe(61617); // untouched shared value
    expect(bingo.host).toBe("bingo.local");
  });

  test("null removes a shared Pi, and new Pis can be added", () => {
    writeConfig(undefined, "pis:\n  bingo: null\n  mine: { host: 10.0.0.5 }\n");
    expect(loadConfig().pis.map((p) => p.id).sort()).toEqual(["bluey", "mine"]);
  });

  test("a component source is replaced wholesale, never mixed", () => {
    writeConfig(undefined, "components:\n  operator:\n    source: { mode: local, path: ../operator }\n");
    expect(loadConfig().components.operator.source).toEqual({ mode: "local", path: "../operator" });
  });

  test("env maps merge key by key", () => {
    writeConfig(undefined, "components:\n  vision:\n    env: { POSE_SPINNING: '0' }\n");
    expect(loadConfig().components.vision.env).toEqual({ POSE_THREADS: "2", POSE_SPINNING: "0" });
  });

  test("reports problems instead of throwing", () => {
    writeConfig(
      "components:\n  operator: { source: { mode: git, repo: x } }\n  vision: { source: { mode: nope } }\npis:\n  Bad_Id: { name: x }\n",
    );
    const { problems } = loadConfig();
    expect(problems).toContain("components.operator.source: git mode needs repo and ref");
    expect(problems).toContain("components.vision.source.mode must be git, local or builtin");
    expect(problems).toContain("components.camera.source is missing");
    expect(problems.some((p) => p.includes('Pi id "Bad_Id"'))).toBe(true);
    expect(problems).toContain("pis.Bad_Id.host is required");
  });

  test("an unknown controller type is a problem", () => {
    writeConfig(undefined, "pis:\n  bingo:\n    arm: { controller: scorbot }\n");
    expect(loadConfig().problems).toContain("pis.bingo.arm.controller must be native or talos");
  });

  test("a legacy esp-one-axis controller in gaia.local.yaml becomes talos", () => {
    writeConfig(undefined, "pis:\n  bingo:\n    arm: { controller: esp-one-axis }\n");
    expect(loadConfig().pis.find((p) => p.id === "bingo")!.arm.controller).toBe("talos");
    expect(localYaml()).toEqual({ pis: { bingo: { arm: { controller: "talos" } } } });
  });

  test("pis as a list is a problem", () => {
    writeConfig("pis:\n  - { host: a }\n");
    expect(loadConfig().problems.some((p) => p.startsWith("pis must be a map"))).toBe(true);
  });

  test("unparseable YAML is a problem", () => {
    writeConfig("pis: [unclosed\n");
    expect(loadConfig().problems.some((p) => p.startsWith("Could not parse config"))).toBe(true);
  });
});

describe("saving settings", () => {
  test("saving a shared Pi writes only what differs", () => {
    const { entry } = piEntry("bingo")!;
    savePiEntry("bingo", { ...entry, arm: { ...(entry.arm as object), visionPort: 7000 } });
    expect(localYaml()).toEqual({ pis: { bingo: { arm: { visionPort: 7000 } } } });
    expect(piEntry("bingo")!.changed).toEqual(["arm.visionPort"]);
  });

  test("saving an unchanged Pi leaves no local file content", () => {
    savePiEntry("bingo", piEntry("bingo")!.entry);
    expect(localYaml()).toBeNull();
  });

  test("dropping a shared field writes null", () => {
    const { arm, ...rest } = piEntry("bingo")!.entry as Record<string, unknown>;
    savePiEntry("bingo", rest);
    expect(localYaml()).toEqual({ pis: { bingo: { arm: null } } });
  });

  test("removing a shared Pi hides it; reset restores it", () => {
    removePi("bingo");
    expect(piEntry("bingo")).toBeUndefined();
    expect(removedSharedPis()).toEqual([{ id: "bingo", name: "Bingo" }]);
    expect(piIdTaken("bingo")).toBe(true);
    resetPi("bingo");
    expect(piEntry("bingo")?.origin).toBe("shared");
    expect(removedSharedPis()).toEqual([]);
  });

  test("removing a local Pi deletes it", () => {
    savePiEntry("mine", { host: "10.0.0.5" });
    expect(piEntry("mine")?.origin).toBe("local");
    removePi("mine");
    expect(piEntry("mine")).toBeUndefined();
    expect(piIdTaken("mine")).toBe(false);
  });

  test("local source override round-trips", () => {
    saveLocalSource("operator", { mode: "local", path: "../operator" });
    expect(localOverrideFor("operator")).toBe(true);
    expect(loadConfig().components.operator.source).toEqual({ mode: "local", path: "../operator" });
    expect(sharedSource("operator")).toEqual({ mode: "git", repo: "https://example.com/operator.git", ref: "main" });
    clearLocalSource("operator");
    expect(localOverrideFor("operator")).toBe(false);
    expect(loadConfig().components.operator.source).toMatchObject({ mode: "git" });
  });

  test("a local null removes a shared field from the section", () => {
    writeConfig(undefined, "pis:\n  bingo:\n    arm: { visionPort: null }\n");
    const s = section(["pis", "bingo"]);
    expect(s.value.arm).toEqual({ operatorPort: 61617 });
    expect(s.changed).toEqual(["arm.visionPort"]);
  });

  test("section reports changed fields", () => {
    writeConfig(undefined, "components:\n  vision:\n    model: other.onnx\n");
    const s = section(["components", "vision"]);
    expect(s.changed).toEqual(["model"]);
    expect(s.value.model).toBe("other.onnx");
  });
});

test("describeSource", () => {
  expect(describeSource({ mode: "git", repo: "https://github.com/talos-rit/operator.git", ref: "main" })).toBe("talos-rit/operator @ main");
  expect(describeSource({ mode: "local", path: "../op" })).toBe("working copy ../op");
  expect(describeSource({ mode: "builtin" })).toBe("built into Gaia");
});
