/** "SUPER_ADMIN" → "Super Admin" (role chip text). */
export function roleLabel(role: string): string {
  return role
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}
