import { canChangeOwnPassword } from "@/lib/rbac/check";
import { roleLabel } from "@/lib/rbac/role-label";
import AccountMenu from "./AccountMenu";

/** Account menu of the signed-in user (server part: what the role may do). */
export default function UserMenu({ name, role, onDark }: { name: string; role: string; onDark?: boolean }) {
  return <AccountMenu name={name} role={roleLabel(role)} canChangePassword={canChangeOwnPassword(role)} onDark={onDark} />;
}
