import { writeFileSync, rmSync } from "node:fs";
import { CONFIG_FILE, LOCAL_CONFIG_FILE, loadConfig, piFromEntry, type Config, type PiCfg } from "../src/core/config.ts";
import type { Container, PiState, ProbeData } from "../src/core/status.ts";

export const SHARED_YAML = `
stack: { dir: talos-stack, project: talos }
components:
  operator:
    source: { mode: git, repo: https://example.com/operator.git, ref: main }
  vision:
    source: { mode: git, repo: https://example.com/pi-vision.git, ref: main }
    env: { POSE_THREADS: "2" }
  camera:
    source: { mode: git, repo: https://example.com/cam.git, ref: main }
pis:
  bingo:
    name: Bingo
    host: bingo.local
    arm: { operatorPort: 61617, visionPort: 5052 }
  bluey:
    name: Bluey
    host: bluey.local
    arm: { controller: esp-one-axis, telemetry: false }
`;

/** Write the shared config and (optionally) gaia.local.yaml into the test config dir. */
export function writeConfig(shared = SHARED_YAML, local?: string) {
  writeFileSync(CONFIG_FILE, shared);
  if (local === undefined) rmSync(LOCAL_CONFIG_FILE, { force: true });
  else writeFileSync(LOCAL_CONFIG_FILE, local);
}

export function testConfig(): Config {
  writeConfig();
  return loadConfig();
}

export const testPi = (arm: Record<string, unknown> = {}): PiCfg => piFromEntry("bingo", { name: "Bingo", host: "bingo.local", arm });

export const NOW = 1_800_000_000; // Pi clock, seconds

export const running = (service: string, startedSecsAgo = 600, project = "talos"): Container => ({
  name: `${project}-${service}-1`,
  image: `talos/${service}`,
  state: "running",
  status: "Up 10 minutes",
  project,
  service,
  started_at: new Date((NOW - startedSecsAgo) * 1000).toISOString(),
});

/** A Pi where everything is up and healthy; tests override the parts they care about. */
export function healthyProbe(pi: PiCfg): ProbeData {
  return {
    t: NOW,
    host: {
      hostname: "bingo",
      kernel: "6.6",
      uptime_s: 9999,
      load: 0.5,
      temp_c: 50,
      throttled: "0x0",
      mem_avail_mb: 2000,
      mem_total_mb: 4000,
      cma_mb: 512,
      disk_free_gb: 20,
      machine_id: "aaaa",
    },
    units: { "mediamtx.service": "inactive" },
    runtime: { kind: "system", up: true, error: null },
    containers: ["operator", "camera", "mediamtx", "vision"].map((s) => running(s)),
    devices: {
      serial: { path: `/dev/talos-${pi.id}-serial`, exists: true, target: "ttyUSB0" },
      camera: { path: `/dev/talos-${pi.id}-camera`, exists: true, target: "video0" },
      encoder: { path: "/dev/video11", exists: true, target: null },
    },
    stack: { deployed: true, manifest: null },
    mediamtx: {
      api: true,
      error: null,
      paths: [{ name: pi.arm.rtspPath, ready: true, tracks: ["H264"], bytes_received: 5e7, readers: 1, source: "rtspSession" }],
    },
    operator: { listening: true, log: { age_s: 2, tail: [] } },
    vision: {
      reachable: true,
      error: null,
      status: {
        tracking_enabled: false,
        state: "IDLE",
        fps: 3.5,
        fault: null,
        observation_age_s: 0.3,
        pose: { available: true, input: null },
        operator: { connected: true, host: "127.0.0.1", port: pi.arm.operatorPort },
        telemetry: { received: true, age_s: 0.5 },
      },
      control: { has_profile_field: true, controller_profile: pi.arm.controller, owner: null, enabled: true },
      observations: { enabled: true, sequence: 100, detections: 1, fps: 3.5, inference_s: 0.2 },
    },
  };
}

export const stateOf = (data: ProbeData, extra: Partial<PiState> = {}): PiState => ({
  reachable: true,
  at: Date.now(),
  data,
  rtsp: { url: "rtsp://x", how: "ffprobe", ok: true, ms: 900, codec: "h264", width: 1280, height: 720, fps: "10/1", packets: 30, keyframes: 3, measured_fps: 10, window_s: 3, bytes: 300000, at: Date.now(), pi_t: NOW },
  ...extra,
});
