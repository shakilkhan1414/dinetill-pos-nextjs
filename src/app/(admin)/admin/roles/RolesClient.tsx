"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { Lock, Pencil, Plus, ShieldCheck, Trash2, Eye } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import PageHeader from "@/components/admin/PageHeader";
import { PERMISSIONS, type PermissionKey } from "@/lib/rbac/permissions";
import { roleLabel } from "@/lib/rbac/role-label";
import type { RoleRow } from "@/server/roles/roles";
import { brand } from "@/theme/theme";
import { deleteRoleAction } from "./actions";
import RoleDialog from "./RoleDialog";

type Toast = { severity: "success" | "error"; message: string };

const displayName = (r: RoleRow) => (r.isSystem ? roleLabel(r.name) : r.name);

/** Roles page: one card per role; edit opens RoleDialog, custom roles can be deleted when unused. */
/** `grantable`: keys the actor may add to a role (null = all, Super Admin). */
export default function RolesClient({ roles, grantable }: { roles: RoleRow[]; grantable: PermissionKey[] | null }) {
  const router = useRouter();
  const [editing, setEditing] = useState<RoleRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<RoleRow | null>(null);
  const [pending, startTransition] = useTransition();
  const [toast, setToast] = useState<Toast | null>(null);

  const confirmDelete = () => {
    const role = deleting;
    if (!role) return;
    startTransition(async () => {
      let r;
      try {
        r = await deleteRoleAction({ id: role.id });
      } catch {
        r = { ok: false as const, error: "Could not reach the server. Please try again." };
      }
      setDeleting(null);
      if (r.ok) {
        setToast({ severity: "success", message: `Role “${displayName(role)}” deleted` });
        router.refresh();
      } else setToast({ severity: "error", message: r.error });
    });
  };

  return (
    <Box sx={{ maxWidth: 1180 }}>
      <PageHeader
        overline="Settings"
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
          <Paper key={r.id} variant="outlined" sx={{ borderRadius: "14px", p: { xs: 2, md: 2.5 }, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 2 }}>
            <Box sx={{ color: r.readOnly ? brand.red : brand.muted, display: "grid", placeItems: "center" }} aria-hidden>
              {r.readOnly ? <Lock size={22} /> : <ShieldCheck size={22} />}
            </Box>
            <Box sx={{ flex: "1 1 280px", minWidth: 0 }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <Typography sx={{ fontWeight: 800, fontSize: 18 }}>{displayName(r)}</Typography>
                {r.isSystem ? <Chip size="small" label="Built-in" variant="outlined" /> : null}
                {r.readOnly ? <Chip size="small" label="Read-only" color="primary" /> : null}
                {r.isOwn ? <Chip size="small" label="Your role" sx={{ bgcolor: brand.creamDeep }} /> : null}
              </Box>
              {r.description ? (
                <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.25 }}>
                  {r.description}
                </Typography>
              ) : null}
            </Box>
            <Box sx={{ display: "flex", gap: 3, color: "text.secondary" }}>
              <Typography variant="body2">
                <Box component="span" sx={{ fontWeight: 800, color: "text.primary", fontVariantNumeric: "tabular-nums" }}>
                  {r.permissionKeys.length}
                </Box>
                /{PERMISSIONS.length} permissions
              </Typography>
              <Typography variant="body2">
                <Box component="span" sx={{ fontWeight: 800, color: "text.primary", fontVariantNumeric: "tabular-nums" }}>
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
          </Paper>
        ))}
      </Box>

      {editing !== null ? (
        <RoleDialog
          role={editing === "new" ? null : editing}
          grantable={grantable}
          onClose={() => setEditing(null)}
          onSaved={(row, created) => {
            setEditing(null);
            setToast({ severity: "success", message: created ? `Role “${row.name}” created` : `Role “${displayName(row)}” saved` });
            router.refresh();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete role?"
        message={deleting ? `“${displayName(deleting)}” will be removed. This cannot be undone.` : ""}
        confirmLabel="Delete"
        tone="danger"
        loading={pending}
        onConfirm={confirmDelete}
        onClose={() => setDeleting(null)}
      />

      <Snackbar
        open={toast !== null}
        autoHideDuration={4000}
        onClose={(_, reason) => reason !== "clickaway" && setToast(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        {toast ? (
          <Alert severity={toast.severity} variant="filled" onClose={() => setToast(null)} sx={{ width: "100%" }}>
            {toast.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
