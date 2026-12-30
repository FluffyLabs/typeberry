import fs from "node:fs";
import os from "node:os";
import v8 from "node:v8";
import type { Logger } from "@typeberry/utils";

const toGiB = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GiB`;

/**
 * Log details about the host the node is running on (cpu, memory, platform)
 * and the memory limits that apply to the process.
 */
export function logHostEnvironment(logger: Logger): void {
  const cpus = os.cpus();
  const cpuModel = cpus[0]?.model ?? "unknown";

  logger.info`💻 Platform: ${os.platform()}/${os.arch()}, Node ${process.version}.`;
  logger.info`⚙️ CPU: ${cpuModel} (${cpus.length} cores, ${os.availableParallelism()} available).`;
  logger.info`🧠 Memory: ${toGiB(os.freemem())} free / ${toGiB(os.totalmem())} total (host).`;
  logger.info`📦 V8 heap limit: ${toGiB(v8.getHeapStatistics().heap_size_limit)}.`;

  // On Linux the process can be capped well below host memory by the container
  // runtime (cgroup) or an address-space ulimit. os.totalmem() reflects neither,
  // so surface them explicitly to make OOMs diagnosable.
  const cgroupLimit = readCgroupMemoryLimit();
  if (cgroupLimit !== null) {
    logger.info`🐳 cgroup memory limit: ${toGiB(cgroupLimit)}.`;
  }
  const addressSpaceLimit = readAddressSpaceLimit();
  if (addressSpaceLimit !== null) {
    logger.info`🚧 Address space limit (ulimit -v): ${toGiB(addressSpaceLimit)}.`;
  }
}

/** Read the cgroup (v2, then v1) memory limit in bytes, or null if unlimited / unavailable. */
function readCgroupMemoryLimit(): number | null {
  if (os.platform() !== "linux") {
    return null;
  }
  // cgroup v2 first, then the v1 fallback path.
  for (const path of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const raw = fs.readFileSync(path, "utf8").trim();
      if (raw === "max") {
        return null; // cgroup v2 sentinel for "no limit"
      }
      const value = Number(raw);
      // cgroup v1 reports a value close to 2^63 when unbounded; treat anything at or
      // above host memory as effectively no limit.
      if (!Number.isFinite(value) || value <= 0 || value >= os.totalmem()) {
        return null;
      }
      return value;
    } catch {
      // file missing or unreadable, fall through to the next candidate
    }
  }
  return null;
}

/** Read the soft RLIMIT_AS (address space, i.e. `ulimit -v`) in bytes, or null if unlimited / unavailable. */
function readAddressSpaceLimit(): number | null {
  if (os.platform() !== "linux") {
    return null;
  }
  try {
    const limits = fs.readFileSync("/proc/self/limits", "utf8");
    const line = limits.split("\n").find((l) => l.startsWith("Max address space"));
    if (line === undefined) {
      return null;
    }
    // Columns are: name (multi-word), soft limit, hard limit, units.
    const soft = line.slice("Max address space".length).trim().split(/\s+/)[0];
    if (soft === undefined || soft === "unlimited") {
      return null;
    }
    const value = Number(soft);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    // /proc not mounted or unreadable
    return null;
  }
}
