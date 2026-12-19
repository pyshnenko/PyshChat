export function parseAddress(value: string) {
  const match = /^([a-z0-9.-]{1,253})(?::(\d{1,5}))?$/i.exec(value.trim());
  if (!match) return null;
  const port = Number(match[2] ?? 48573);
  return port > 0 && port <= 65535 ? { host: match[1], port } : null;
}
export function formatSize(bytes: number) {
  return bytes < 1024
    ? bytes + ' Б'
    : bytes < 1048576
    ? (bytes / 1024).toFixed(1) + ' КБ'
    : (bytes / 1048576).toFixed(1) + ' МБ';
}
