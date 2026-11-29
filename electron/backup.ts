/**
 * 备份基础设施（纯 Node，零进程启动）。
 * 导出：manifest + serializeDatabase 字节 → writeZip（deflateRawSync + CRC32 + ZIP 头结构）。
 * 导入：readZipEntry 解析中央目录按条目读取并校验 CRC；pg.db 字节落临时文件喂
 * restoreBackupData（node:sqlite 只能按路径打开，这是唯一的临时文件）。
 * 与 prompt-manager 同款思路，不引入第三方依赖；只支持本场景需要的形式：
 * 少量条目、标准 deflate、无 zip64 / 加密 / 数据描述符。
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { SCHEMA_VERSION } from "./db";
import type { BackupStats } from "../src/lib/types";

export interface BackupManifest {
  app: "program-groups";
  schemaVersion: number;
  exportedAt: string;
  stats: BackupStats;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

/** ZIP CRC-32（IEEE 802.3 多项式），表驱动 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** ZIP 头要求的 DOS 时间（本地时间，2 秒精度） */
function dosTimestamp(date: Date): { dosTime: number; dosDate: number } {
  return {
    dosTime: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    dosDate:
      ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** 写标准 deflate ZIP：本地文件头 + 中央目录 + EOCD；条目极少，不涉及 zip64 */
export function writeZip(zipPath: string, entries: ZipEntryInput[]): void {
  const now = dosTimestamp(new Date());
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const deflated = deflateRawSync(data, { level: 9 });
    /* 极小或高熵内容可能压不小，压不大就原样存（method 0） */
    const useDeflate = deflated.length < data.length;
    const payload = useDeflate ? deflated : data;
    const crc = crc32(data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(LOCAL_SIGNATURE, 0);
    local.writeUInt16LE(20, 4); // version needed: 2.0
    local.writeUInt16LE(0, 6); // flags：无数据描述符，尺寸直接写死
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(now.dosTime, 10);
    local.writeUInt16LE(now.dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, payload);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(CENTRAL_SIGNATURE, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(useDeflate ? 8 : 0, 10);
    central.writeUInt16LE(now.dosTime, 12);
    central.writeUInt16LE(now.dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  writeFileSync(zipPath, Buffer.concat([...localParts, ...centralParts, eocd]));
}

/**
 * 读取 ZIP 内单个条目并校验 CRC（标准 ZIP，无 zip64；pg 导出即此格式）。
 * 只解析中央目录与本地头定位数据区，method 8 用 zlib 原始解压，method 0 原样返回。
 */
export function readZipEntry(zipPath: string, entryName: string): Buffer {
  const buf = readFileSync(zipPath);
  /* 从文件尾向前找 End of Central Directory（注释最长 65535 字节） */
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 22 - 65_536; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("不是有效的 ZIP 备份包");
  const entryCount = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < entryCount; i += 1) {
    if (buf.readUInt32LE(offset) !== CENTRAL_SIGNATURE) throw new Error("备份包目录损坏");
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const expectedCrc = buf.readUInt32LE(offset + 16);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.toString("utf8", offset + 46, offset + 46 + nameLength);
    const advance = 46 + nameLength + extraLength + commentLength;
    if (name !== entryName) {
      offset += advance;
      continue;
    }
    /* 本地头 30 字节 + 文件名 + extra 之后才是数据；尺寸以中央目录为准 */
    const dataStart =
      localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    const data = method === 0 ? raw : inflateRawSync(raw);
    if (crc32(data) !== expectedCrc) throw new Error("备份包数据损坏（CRC 校验失败）");
    return data;
  }
  throw new Error(`${entryName} 不在备份包内`);
}

/** 一次性临时目录，调用方负责 rmSync 清理 */
export function createTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `${prefix}-`));
}

export function removeTempDir(tempDir: string): void {
  rmSync(tempDir, { recursive: true });
}

export function buildBackupManifest(stats: BackupStats): BackupManifest {
  return {
    app: "program-groups",
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    stats,
  };
}

/** 解析并校验 manifest 文本：app 标识与结构版本必须匹配当前应用 */
export function parseBackupManifest(raw: string): BackupManifest {
  const manifest = JSON.parse(raw) as Partial<BackupManifest>;
  if (manifest.app !== "program-groups") {
    throw new Error("所选文件不是 pg 的备份");
  }
  if (typeof manifest.schemaVersion !== "number" || manifest.schemaVersion > SCHEMA_VERSION) {
    throw new Error(`备份结构版本较新，请升级应用后再导入`);
  }
  return manifest as BackupManifest;
}
