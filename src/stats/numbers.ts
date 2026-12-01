export function parseCount(digits: string): number {
  return parseInt(digits.replace(/,/g, ""), 10);
}

export function parseSignedCount(sign: string, digits: string): number {
  return (sign === "+" ? 1 : -1) * parseCount(digits);
}
