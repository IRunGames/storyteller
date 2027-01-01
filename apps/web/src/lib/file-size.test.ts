import { describe, it } from "node:test";
import { expect } from "expect";

import { formatFileSize } from "./file-size";

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

describe("formatFileSize", () => {
  it("counts whole bytes below a kilobyte", () => {
    expect(formatFileSize(0)).toBe("0 bytes");
    expect(formatFileSize(1)).toBe("1 byte");
    expect(formatFileSize(1023)).toBe("1023 bytes");
  });

  it("takes the largest unit that leaves at least 1, in 1,024s", () => {
    expect(formatFileSize(KB)).toBe("1 KB");
    expect(formatFileSize(1536)).toBe("1.5 KB");
    expect(formatFileSize(MB)).toBe("1 MB");
    expect(formatFileSize(3.4 * MB)).toBe("3.4 MB");
    expect(formatFileSize(GB)).toBe("1 GB");
    expect(formatFileSize(2.25 * GB)).toBe("2.3 GB");
    expect(formatFileSize(1024 * GB)).toBe("1 TB");
    expect(formatFileSize(5000 * 1024 * GB)).toBe("5000 TB");
  });

  it("drops the tenths from 10 up", () => {
    expect(formatFileSize(9.5 * MB)).toBe("9.5 MB");
    expect(formatFileSize(10 * MB)).toBe("10 MB");
    expect(formatFileSize(12.4 * MB)).toBe("12 MB");
    expect(formatFileSize(512 * KB)).toBe("512 KB");
  });

  it("steps up a unit rather than saying 1024 of the one below", () => {
    expect(formatFileSize(MB - 1)).toBe("1 MB");
    expect(formatFileSize(GB - 1)).toBe("1 GB");
  });
});
