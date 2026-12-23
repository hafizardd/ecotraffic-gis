// Every time in the interface is Western Indonesian Time, whatever the
// browser's own zone is.
export const WIB_TIME_ZONE = "Asia/Jakarta";
const WIB_OFFSET_MS = 7 * 3600000;

export function toWibParts(iso: string): { date: string; time: string } {
  const shifted = new Date(Date.parse(iso) + WIB_OFFSET_MS).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

export function fromWibParts(date: string, time: string): string {
  return new Date(`${date}T${time}:00+07:00`).toISOString();
}
