import { crc32 } from "node:zlib";

/* Minimal streaming ZIP writer shared by content exports and spreadsheet
   exports. Entries are stored (images are already compressed), names are
   UTF-8, and ZIP64 records are added only when the archive passes the
   classic 4 GiB / 65535 entry limits. */

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;

function dosTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

type Central = { name: Buffer; crc: number; size: number; offset: number; time: number; date: number };

export class ZipWriter {
  private offset = 0;
  private entries: Central[] = [];
  private stamp = dosTime(new Date());

  /** Local header and data of one stored file. */
  file(name: string, data: Buffer): Buffer[] {
    const n = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(0, 8);
    h.writeUInt16LE(this.stamp.time, 10);
    h.writeUInt16LE(this.stamp.date, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(n.length, 26);
    h.writeUInt16LE(0, 28);
    this.entries.push({ name: n, crc, size: data.length, offset: this.offset, ...this.stamp });
    this.offset += h.length + n.length + data.length;
    return [h, n, data];
  }

  /** Central directory and end records. */
  finish(): Buffer {
    const parts: Buffer[] = [];
    const start = this.offset;
    for (const e of this.entries) {
      const big = e.offset > MAX32;
      const extra = big ? Buffer.alloc(12) : Buffer.alloc(0);
      if (big) {
        extra.writeUInt16LE(0x0001, 0);
        extra.writeUInt16LE(8, 2);
        extra.writeBigUInt64LE(BigInt(e.offset), 4);
      }
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(big ? 45 : 20, 4);
      c.writeUInt16LE(big ? 45 : 20, 6);
      c.writeUInt16LE(0x0800, 8);
      c.writeUInt16LE(0, 10);
      c.writeUInt16LE(e.time, 12);
      c.writeUInt16LE(e.date, 14);
      c.writeUInt32LE(e.crc, 16);
      c.writeUInt32LE(e.size, 20);
      c.writeUInt32LE(e.size, 24);
      c.writeUInt16LE(e.name.length, 28);
      c.writeUInt16LE(extra.length, 30);
      c.writeUInt32LE(big ? MAX32 : e.offset, 42);
      parts.push(c, e.name, extra);
    }
    const size = parts.reduce((n, b) => n + b.length, 0);
    const zip64 = start > MAX32 || this.entries.length > MAX16 || size > MAX32;
    if (zip64) {
      const r = Buffer.alloc(56);
      r.writeUInt32LE(0x06064b50, 0);
      r.writeBigUInt64LE(44n, 4);
      r.writeUInt16LE(45, 12);
      r.writeUInt16LE(45, 14);
      r.writeBigUInt64LE(BigInt(this.entries.length), 24);
      r.writeBigUInt64LE(BigInt(this.entries.length), 32);
      r.writeBigUInt64LE(BigInt(size), 40);
      r.writeBigUInt64LE(BigInt(start), 48);
      const l = Buffer.alloc(20);
      l.writeUInt32LE(0x07064b50, 0);
      l.writeBigUInt64LE(BigInt(start + size), 8);
      l.writeUInt32LE(1, 16);
      parts.push(r, l);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Math.min(this.entries.length, MAX16), 8);
    end.writeUInt16LE(Math.min(this.entries.length, MAX16), 10);
    end.writeUInt32LE(Math.min(size, MAX32), 12);
    end.writeUInt32LE(Math.min(start, MAX32), 16);
    parts.push(end);
    return Buffer.concat(parts);
  }
}
