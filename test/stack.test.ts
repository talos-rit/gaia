import { expect, test } from "bun:test";
import { composeFile, composeYaml, toYaml, udevRules } from "../src/core/stack.ts";
import { testConfig, testPi } from "./fixtures.ts";

const cfg = testConfig();
const images = { operator: "talos/operator:1", camera: "talos/camera:1", mediamtx: "talos/mediamtx:1", vision: "talos/vision:1" };

test("compose YAML parses back to exactly the compose object", () => {
  for (const pi of [testPi(), testPi({ encoder: "software", controller: "esp-one-axis" })]) {
    expect(Bun.YAML.parse(composeYaml(cfg, pi, images))).toEqual(JSON.parse(JSON.stringify(composeFile(cfg, pi, images))));
  }
});

test("toYaml quotes strings YAML would otherwise reinterpret", () => {
  const tricky = { a: "::", b: "no", c: "8s", d: "-b:v", e: "0123", f: "null", "weird key": ["yes", "~"], g: {}, h: [] };
  expect(Bun.YAML.parse(toYaml(tricky))).toEqual(tricky);
});

test("Operator never restarts on its own (that would HOME the arm)", () => {
  const svc = (composeFile(cfg, testPi(), images) as any).services;
  expect(svc.operator.restart).toBe("no");
  for (const s of ["camera", "mediamtx", "vision"]) expect(svc[s].restart).toBe("unless-stopped");
});

test("per-Pi ports and devices reach the services", () => {
  const pi = testPi({ operatorPort: 61617, visionPort: 5052, encoder: "software" });
  const svc = (composeFile(cfg, pi, images) as any).services;
  expect(svc.vision.command).toContain("5052");
  expect(svc.vision.command).toContain("61617");
  expect(svc.vision.environment.POSE_THREADS).toBe("2");
  expect(svc.camera.devices).toEqual(["/dev/talos-bingo-camera:/dev/camera"]);
  expect(svc.camera.environment.VIDEO_ENCODER).toBe("libx264");
});

test("udev rules", () => {
  expect(udevRules(testPi())).toBeNull();
  const rules = udevRules(testPi({ usb: { serial: { idPath: "p-1", vendor: "067b" }, camera: { idPath: "p-2" } } }))!;
  expect(rules).toContain('ENV{ID_PATH}=="p-1", ATTRS{idVendor}=="067b", SYMLINK+="talos-bingo-serial"');
  expect(rules).toContain('ENV{ID_PATH}=="p-2", ATTR{index}=="0", SYMLINK+="talos-bingo-camera"');
});
