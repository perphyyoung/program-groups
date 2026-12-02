import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseBackupManifest, readZipEntry, writeZip } from "./backup";

const ENTRIES = [
  { name: "manifest.json", data: Buffer.from('{"app":"program-groups"}', "utf8") },
  { name: "pg.db", data: Buffer.from(new Uint8Array(4096).map((_, i) => i % 251)) },
];

function withTempZip(): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "pg-backup-test-"));
  const path = join(dir, "backup.zip");
  writeZip(path, ENTRIES);
  return { path, cleanup: () => rmSync(dir, { recursive: true }) };
}

describe("writeZip / readZipEntry", () => {
  it("round-trip：写出的条目逐字节读回", () => {
    const { path, cleanup } = withTempZip();
    try {
      for (const { name, data } of ENTRIES) {
        expect(Buffer.from(readZipEntry(path, name)).equals(data)).toBe(true);
      }
    } finally {
      cleanup();
    }
  });

  it("非 ZIP 文件与缺失条目给出明确报错", () => {
    const dir = mkdtempSync(join(tmpdir(), "pg-backup-test-"));
    try {
      const bad = join(dir, "bad.zip");
      writeFileSync(bad, Buffer.from("not a zip"));
      expect(() => readZipEntry(bad, "manifest.json")).toThrow("不是有效的 ZIP 备份包");

      const { path, cleanup } = withTempZip();
      try {
        expect(() => readZipEntry(path, "nope.json")).toThrow("nope.json 不在备份包内");
      } finally {
        cleanup();
      }
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("数据被篡改时 CRC 校验失败", () => {
    const { path, cleanup } = withTempZip();
    try {
      const raw = readFileSync(path);
      /* 找到 pg.db 的中央目录项，改写 CRC 字段模拟损坏 */
      for (let i = 0; i < raw.length - 46; i += 1) {
        if (
          raw.readUInt32LE(i) === 0x02014b50 &&
          raw.toString("utf8", i + 46, i + 51) === "pg.db"
        ) {
          raw.writeUInt32LE(0xdeadbeef, i + 16);
        }
      }
      const tampered = join(tmpdir(), "pg-backup-test-tampered.zip");
      writeFileSync(tampered, raw);
      try {
        expect(() => readZipEntry(tampered, "pg.db")).toThrow("CRC 校验失败");
      } finally {
        rmSync(tampered);
      }
    } finally {
      cleanup();
    }
  });
});

describe("parseBackupManifest", () => {
  it("拒绝非 pg 备份与更新的结构版本", () => {
    expect(() => parseBackupManifest('{"app":"other"}')).toThrow("不是 pg 的备份");
    expect(() => parseBackupManifest('{"app":"program-groups","schemaVersion":999}')).toThrow(
      "结构版本较新",
    );
  });
});
