const UNITS = ["KB", "MB", "GB", "TB"] as const;

/**
 * A file's size as a person reads one: whole bytes under 1,024, then the
 * largest of KB, MB, GB and TB that leaves a number of at least 1, to one
 * decimal place below 10 and none from there up ("9.5 MB", "12 MB"), since
 * the tenths stop mattering once the number has two digits. Counted in
 * 1,024s, as the upload limits are (MAX_IMAGE_BYTES is 10 * 1024 * 1024).
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  let value = bytes / 1024;
  let unit = 0;
  // 1023.96 KB would round to "1024 KB", so the step up is taken on the
  // rounded number rather than the exact one.
  while (rounded(value) >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${rounded(value)} ${UNITS[unit]}`;
}

function rounded(value: number): number {
  return value < 9.95 ? Math.round(value * 10) / 10 : Math.round(value);
}
