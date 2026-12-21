export function isParticipantRoute(path: string): boolean {
  return path === "/participant" || path.startsWith("/participant/");
}
