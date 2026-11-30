import { describe, expect, test } from "bun:test";
import { componentHealth, fmtAge, hostHealth, piLevel, worst } from "../src/core/status.ts";
import { healthyProbe, NOW, running, stateOf, testConfig, testPi } from "./fixtures.ts";

const cfg = testConfig();
const pi = testPi();
const health = (mutate: (d: ReturnType<typeof healthyProbe>) => void, svc: "operator" | "camera" | "mediamtx" | "vision", p = pi) => {
  const d = healthyProbe(p);
  mutate(d);
  return componentHealth(cfg, p, stateOf(d), svc);
};

test("a healthy Pi is ok everywhere", () => {
  const st = stateOf(healthyProbe(pi));
  for (const svc of ["operator", "camera", "mediamtx", "vision"] as const) expect(componentHealth(cfg, pi, st, svc).level).toBe("ok");
  expect(hostHealth(cfg, pi, st)).toMatchObject({ level: "ok", summary: "healthy" });
  expect(piLevel(cfg, pi, st)).toBe("ok");
});

describe("Pi level", () => {
  test("unreachable before any data is bad", () => {
    expect(piLevel(cfg, pi, { reachable: false, error: "timeout" })).toBe("bad");
  });
  test("not polled yet is unknown", () => {
    expect(hostHealth(cfg, pi, { reachable: null }).level).toBe("unknown");
    expect(componentHealth(cfg, pi, { reachable: null }, "vision").summary).toBe("waiting for first poll…");
  });
  test("an online Pi with a stopped service is partial, not off", () => {
    const d = healthyProbe(pi);
    d.containers = d.containers!.filter((c) => c.service !== "vision");
    expect(piLevel(cfg, pi, stateOf(d))).toBe("partial");
  });
});

describe("containers", () => {
  test("crashed container is bad; Ctrl-C exit (130) is just off", () => {
    const crash = (code: number) =>
      health((d) => {
        d.containers = d.containers!.map((c) => (c.service === "camera" ? { ...c, state: "exited", exit_code: code, status: `Exited (${code})` } : c));
      }, "camera");
    expect(crash(1)).toMatchObject({ level: "bad", summary: "crashed: Exited (1)" });
    expect(crash(130).level).toBe("off");
  });
  test("not deployed vs. deployed but not started", () => {
    const none = (deployed: boolean) =>
      health((d) => {
        d.containers = [];
        d.stack.deployed = deployed;
      }, "operator").summary;
    expect(none(false)).toBe("not deployed");
    expect(none(true)).toBe("no container (use Start)");
  });
  test("Docker down", () => {
    expect(health((d) => (d.runtime = { kind: "system", up: false, error: "no socket" }), "vision").level).toBe("off");
  });
});

describe("operator", () => {
  test("missing serial device", () => {
    expect(health((d) => (d.devices.serial.exists = false), "operator").level).toBe("bad");
  });
  test("not listening: warn while young (homing), bad later", () => {
    const notListening = (age: number) =>
      health((d) => {
        d.operator.listening = false;
        d.containers = d.containers!.map((c) => (c.service === "operator" ? running("operator", age) : c));
      }, "operator").level;
    expect(notListening(10)).toBe("warn");
    expect(notListening(600)).toBe("bad");
  });
  test("stale telemetry is bad", () => {
    expect(health((d) => (d.vision.status!.telemetry.age_s = 30), "operator").summary).toStartWith("arm telemetry stale");
  });
  test("controller fault is bad", () => {
    expect(health((d) => (d.vision.status!.fault = "E-STOP"), "operator").summary).toBe("arm controller fault: E-STOP");
  });
  test("telemetry: false skips the telemetry check", () => {
    const blind = testPi({ telemetry: false });
    expect(health((d) => (d.vision.status!.telemetry = { received: false, age_s: null }), "operator", blind).level).toBe("ok");
  });

  test("missing telemetry: the hint depends on the controller type", () => {
    const hint = (controller: string) =>
      health((d) => (d.vision.status!.telemetry = { received: false, age_s: null }), "operator", testPi({ controller })).details.at(-1);
    expect(hint("talos")).toBe("Try Troubleshoot > Reset ESP.");
    expect(hint("native")).toBe("Is the controller powered? Is the serial cable seated?");
  });
});

describe("camera", () => {
  test("slow stream warns", () => {
    const d = healthyProbe(pi);
    const h = componentHealth(cfg, pi, stateOf(d, { rtsp: { ...stateOf(d).rtsp!, measured_fps: 3 } }), "camera");
    expect(h.level).toBe("warn");
    expect(h.summary).toContain("expected 10");
  });
  test("an RTSP result older than the container is ignored", () => {
    const d = healthyProbe(pi);
    expect(componentHealth(cfg, pi, stateOf(d, { rtsp: { ...stateOf(d).rtsp!, pi_t: NOW - 3600 } }), "camera").summary).toBe("checking stream…");
  });
  test("no RTSP server at all", () => {
    expect(health((d) => (d.containers = d.containers!.filter((c) => c.service !== "mediamtx")), "camera").summary).toBe("no RTSP server running");
  });
});

describe("vision", () => {
  test("missing controller_profile field warns (Commander would refuse motion)", () => {
    expect(health((d) => (d.vision.control!.has_profile_field = false), "vision").level).toBe("warn");
  });
  test("profile mismatch warns", () => {
    expect(health((d) => (d.vision.control!.controller_profile = "esp-one-axis"), "vision").summary).toContain("≠ expected native");
  });
  test("no profile because Operator is down is not a mismatch", () => {
    const h = health((d) => {
      d.vision.control!.controller_profile = null;
      d.containers = d.containers!.filter((c) => c.service !== "operator");
    }, "vision");
    expect(h.level).toBe("ok");
    expect(h.details.some((x) => x.startsWith("Operator not running"))).toBe(true);
  });
  test("observations not advancing warns", () => {
    expect(componentHealth(cfg, pi, stateOf(healthyProbe(pi), { seqAdvancing: false }), "vision").summary).toBe("observations not advancing");
  });
  test("pose model unavailable is bad", () => {
    expect(health((d) => (d.vision.status!.pose = { available: false, input: null }), "vision").level).toBe("bad");
  });
});

describe("host", () => {
  test("collects warnings, worst level wins", () => {
    const d = healthyProbe(pi);
    d.host.throttled = "0x50005";
    d.host.disk_free_gb = 1;
    d.units["camera-streamer.service"] = "active";
    const h = hostHealth(cfg, pi, stateOf(d));
    expect(h.level).toBe("bad");
    expect(h.details).toHaveLength(3);
  });
  test("lists running non-Gaia containers", () => {
    const d = healthyProbe(pi);
    d.containers!.push(running("db", 600, "other"));
    expect(hostHealth(cfg, pi, stateOf(d)).foreign.map((c) => c.name)).toEqual(["other-db-1"]);
  });
  test("host MediaMTX alongside the container is a conflict", () => {
    const d = healthyProbe(pi);
    d.units["mediamtx.service"] = "active";
    expect(hostHealth(cfg, pi, stateOf(d)).level).toBe("bad");
  });
  test("low CMA only matters for the hardware encoder", () => {
    const d = healthyProbe(pi);
    d.host.cma_mb = 64;
    expect(hostHealth(cfg, pi, stateOf(d)).level).toBe("warn");
    expect(hostHealth(cfg, testPi({ encoder: "software" }), stateOf(d)).level).toBe("ok");
  });
});

test("worst and fmtAge", () => {
  expect(worst(["ok", "partial", "warn", "off"])).toBe("warn");
  expect(worst([])).toBe("ok");
  expect([fmtAge(5), fmtAge(120), fmtAge(7200), fmtAge(172800), fmtAge(Infinity)]).toEqual(["5s", "2m", "2.0h", "2.0d", "?"]);
});
