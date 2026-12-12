import { describe, expect, it } from "vitest";
import { toUiJobStatus } from "@/lib/domain/types";
import {
  assertValidTransition,
  canTransition,
  isTerminalStatus,
} from "@/lib/jobs/state-machine";

describe("job state machine", () => {
  it("allows expected forward transitions", () => {
    expect(canTransition("QUEUED", "QUEUED")).toBe(true);
    expect(canTransition("QUEUED", "RUNNING")).toBe(true);
    expect(canTransition("QUEUED", "FINALIZING")).toBe(true);
    expect(canTransition("QUEUED", "FAILED")).toBe(true);
    expect(canTransition("RUNNING", "FINALIZING")).toBe(true);
    expect(canTransition("RUNNING", "FAILED")).toBe(true);
    expect(canTransition("FINALIZING", "SUCCEEDED")).toBe(true);
    expect(canTransition("FINALIZING", "FAILED")).toBe(true);
  });

  it("rejects backward or post-terminal transitions", () => {
    expect(canTransition("RUNNING", "QUEUED")).toBe(false);
    expect(canTransition("FINALIZING", "RUNNING")).toBe(false);
    expect(canTransition("SUCCEEDED", "FAILED")).toBe(false);
    expect(canTransition("SUCCEEDED", "RUNNING")).toBe(false);
    expect(canTransition("FAILED", "SUCCEEDED")).toBe(false);
    expect(canTransition("FAILED", "QUEUED")).toBe(false);
    expect(() => assertValidTransition("SUCCEEDED", "FAILED")).toThrow();
  });

  it("identifies terminal statuses accurately", () => {
    expect(isTerminalStatus("QUEUED")).toBe(false);
    expect(isTerminalStatus("RUNNING")).toBe(false);
    expect(isTerminalStatus("FINALIZING")).toBe(false);
    expect(isTerminalStatus("SUCCEEDED")).toBe(true);
    expect(isTerminalStatus("FAILED")).toBe(true);
  });

  it("maps internal statuses to UI lifecycle states", () => {
    expect(toUiJobStatus("QUEUED")).toBe("queued");
    expect(toUiJobStatus("RUNNING")).toBe("running");
    expect(toUiJobStatus("FINALIZING")).toBe("running");
    expect(toUiJobStatus("SUCCEEDED")).toBe("succeeded");
    expect(toUiJobStatus("FAILED")).toBe("failed");
  });
});
