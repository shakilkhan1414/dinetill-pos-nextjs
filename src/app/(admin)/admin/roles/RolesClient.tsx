"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { Lock, Pencil, Plus, ShieldCheck, Trash2, Eye } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import PageHeader from "@/components/admin/PageHeader";
import { PERMISSIONS, type PermissionKey } from "@/lib/rbac/permissions";
import { roleLabel } from "@/lib/rbac/role-label";
import type { RoleRow } from "@/server/roles/roles";
import { ui } from "@/theme/tokens";
import Badge from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { deleteRoleAction } from "./actions";
import RoleDialog from "./RoleDialog";

const displayName = (r: RoleRow) => (r.isSystem ? roleLabel(r.name) : r.name);

/** One card per role; custom roles can be deleted when unused. `grantable`: keys the actor may add to a role (null = all). */
export default function RolesClient({ roles, grantable }: { roles: RoleRow[]; grantable: PermissionKey[] | null }) {
  const router = useRouter();
  const [editing, setEditing] = useState<RoleRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<RoleRow | null>(null);
  const [pending, startTransition] = useTransition();
  const toast = useToast();

  const confirmDelete = () => {
    const role = deleting;
    if (!role) return;
    startTransition(async () => {
      const r = await callAction(() => deleteRoleAction({ id: role.id }));
      setDeleting(null);
      if (r.ok) {
        toast({ severity: "success", message: `Role “${displayName(role)}” deleted` });
        router.refresh();
      } else toast({ severity: "error", message: r.error });
    });
  };

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="Decide what each role may do. Changes apply to signed-in users within a minute."
        actions={
          <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => setEditing("new")}>
            New role
          </Button>
        }
      />

      <Box sx={{ display: "grid", gap: 1.5 }}>
        {roles.map((r) => (
          <Box key={r.id} sx={{ borderRadius: "14px", border: `1px solid ${ui.line}`, bgcolor: ui.surface, p: { xs: 2, md: 2.25 }, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 2 }}>
            <Box sx={{ color: r.readOnly ? ui.primary : ui.muted, display: "grid", placeItems: "center" }} aria-hidden>
              {r.readOnly ? <Lock size={22} /> : <ShieldCheck size={22} />}
            </Box>
            <Box sx={{ flex: "1 1 280px", minWidth: 0 }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <Typography sx={{ fontWeight: 700, fontSize: 18 }}>{displayName(r)}</Typography>
                {r.isSystem ? <Badge>Built-in</Badge> : null}
                {r.readOnly ? <Badge tone="primary">All back office access</Badge> : null}
                {r.isOwn ? <Badge tone="info">Your role</Badge> : null}
              </Box>
              {r.description ? (
                <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.25 }}>
                  {r.description}
                </Typography>
              ) : null}
            </Box>
            <Box sx={{ display: "flex", gap: 3, color: "text.secondary" }}>
              <Typography variant="body2">
                <Box component="span" sx={{ fontWeight: 700, color: "text.primary", fontVariantNumeric: "tabular-nums" }}>
                  {r.permissionKeys.length}
                </Box>
                {" "}of {PERMISSIONS.length} permissions
              </Typography>
              <Typography variant="body2">
                <Box component="span" sx={{ fontWeight: 700, color: "text.primary", fontVariantNumeric: "tabular-nums" }}>
                  {r.userCount}
                </Box>{" "}
                account{r.userCount === 1 ? "" : "s"}
              </Typography>
            </Box>
            <Box sx={{ display: "flex", gap: 1 }}>
              <Button
                size="small"
                variant="outlined"
                startIcon={r.readOnly ? <Eye size={16} /> : <Pencil size={16} />}
                onClick={() => setEditing(r)}
                aria-label={`${r.readOnly ? "View" : "Edit"} ${displayName(r)}`}
              >
                {r.readOnly ? "View" : "Edit"}
              </Button>
              {r.isSystem ? null : (
                <Tooltip title={r.userCount > 0 ? "Move its accounts to another role first" : ""}>
                  <span>
                    <Button
                      size="small"
                      color="error"
                      startIcon={<Trash2 size={16} />}
                      disabled={r.userCount > 0}
                      onClick={() => setDeleting(r)}
                      aria-label={`Delete ${displayName(r)}`}
                    >
                      Delete
                    </Button>
                  </span>
                </Tooltip>
              )}
            </Box>
          </Box>
        ))}
      </Box>

      {editing !== null ? (
        <RoleDialog
          role={editing === "new" ? null : editing}
          grantable={grantable}
          onClose={() => setEditing(null)}
          onSaved={(row, created) => {
            setEditing(null);
            toast({ severity: "success", message: created ? `Role “${row.name}” created` : `Role “${displayName(row)}” saved` });
            router.refresh();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete ${displayName(deleting)}?` : ""}
        message="This can't be undone."
        confirmLabel="Delete"
        tone="danger"
        loading={pending}
        onConfirm={confirmDelete}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
