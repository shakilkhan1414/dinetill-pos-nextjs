"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Alert from "@mui/material/Alert";
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import { Pencil, Percent, Play, Plus, Square, Trash2 } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import DataTable from "@/components/admin/DataTable";
import PageHeader from "@/components/admin/PageHeader";
import DateField from "@/components/ui/DateField";
import { DHAKA_TZ } from "@/lib/dates";
import { campaignStatus, canDelete, canEdit, canPlay, canStop, dhakaInstant, type Campaign } from "@/server/campaigns/rules";
import Pager from "@/components/admin/Pager";
import IconAction from "@/components/admin/IconAction";
import Badge from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { callAction } from "@/lib/call-action";
import { createCampaignAction, deleteCampaignAction, playCampaignAction, stopCampaignAction, updateCampaignAction } from "./actions";

dayjs.extend(utc);
dayjs.extend(timezone);

type Product = { id: number; name: string };

const when = (iso: string) => dayjs(iso).tz(DHAKA_TZ).format("DD MMM YYYY, h:mm A");
const offText = (c: Campaign) => (c.type === "PERCENT" ? `${Number(c.value)}% off` : `৳${Number(c.value)} off each`);
const dayOf = (iso: string) => dayjs(iso).tz(DHAKA_TZ).format("YYYY-MM-DD");
const timeOf = (iso: string) => dayjs(iso).tz(DHAKA_TZ).format("HH:mm");

type Pending = { kind: "play" | "stop" | "delete"; campaign: Campaign };
const CONFIRM = {
  play: { title: "Start this campaign now?", label: "Start now", text: "runs now at the till.", done: "is running", run: playCampaignAction },
  stop: {
    title: "Stop this campaign?",
    label: "Stop campaign",
    text: "stops now. You can start it again before its end date.",
    done: "stopped",
    run: stopCampaignAction,
  },
  delete: {
    title: "Delete this campaign?",
    label: "Delete",
    text: "is removed for good. Past orders keep their discount.",
    done: "deleted",
    run: deleteCampaignAction,
  },
};

function CampaignDialog({ editing, products, onClose, onSaved }: { editing: Campaign | null; products: Product[]; onClose: () => void; onSaved: () => void }) {
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(editing?.name ?? "");
  const [type, setType] = useState<"PERCENT" | "FIXED">(editing?.type ?? "PERCENT");
  const [value, setValue] = useState(editing ? String(Number(editing.value)) : "");
  const [scope, setScope] = useState<"all" | "some">(editing && !editing.allProducts ? "some" : "all");
  const [picked, setPicked] = useState<Product[]>(() => products.filter((p) => editing?.productIds.includes(p.id)));
  const [startDate, setStartDate] = useState(editing ? dayOf(editing.startsAt) : "");
  const [startTime, setStartTime] = useState(editing ? timeOf(editing.startsAt) : "00:00");
  const [endDate, setEndDate] = useState(editing ? dayOf(editing.endsAt) : "");
  const [endTime, setEndTime] = useState(editing ? timeOf(editing.endsAt) : "23:59");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();

  const submit = () => {
    setErrors({});
    setFormError(undefined);
    startTransition(async () => {
      const input = {
        name,
        type,
        value,
        allProducts: scope === "all",
        productIds: picked.map((p) => p.id),
        startsAt: dhakaInstant(startDate, startTime),
        endsAt: dhakaInstant(endDate, endTime),
      };
      const result = await callAction(() => (editing ? updateCampaignAction(editing.id, input) : createCampaignAction(input)));
      if (result.ok) return onSaved();
      setErrors(result.fieldErrors ?? {});
      setFormError(result.error);
    });
  };

  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="campaign-dialog-title">
      <Box
        component="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <DialogTitle id="campaign-dialog-title">{editing ? "Edit campaign" : "New campaign"}</DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
          {formError ? <Alert severity="error">{formError}</Alert> : null}
          <TextField
            label="Name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={!!errors.name}
            helperText={errors.name}
            slotProps={{ htmlInput: { maxLength: 100 } }}
          />
          <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "1fr 1fr" }}>
            <TextField select label="Discount type" value={type} onChange={(e) => setType(e.target.value as "PERCENT" | "FIXED")} sx={{ flex: 1 }}>
              <MenuItem value="PERCENT">Percent off</MenuItem>
              <MenuItem value="FIXED">Taka off each item</MenuItem>
            </TextField>
            <TextField
              label={type === "PERCENT" ? "Percent" : "Taka"}
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))}
              error={!!errors.value}
              helperText={errors.value}
              slotProps={{ htmlInput: { inputMode: "decimal", maxLength: 10 } }}
              sx={{ flex: 1 }}
            />
          </Box>
          <TextField
            select
            label="Applies to"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value as "all" | "some");
              setPicked([]); // "selected" and "except" must not carry over
            }}
          >
            <MenuItem value="all">All items</MenuItem>
            <MenuItem value="some">Selected items</MenuItem>
          </TextField>
          <Autocomplete
            key={scope}
            multiple
            disableCloseOnSelect
            options={products}
            value={picked}
            onChange={(_, v) => setPicked(v)}
            getOptionLabel={(p) => p.name}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(params) => (
              <TextField
                {...params}
                label={scope === "all" ? "Except these items (optional)" : "Items"}
                error={!!errors.productIds}
                helperText={errors.productIds ?? (scope === "all" ? "These get no discount, e.g. water and soft drinks." : undefined)}
              />
            )}
          />
          <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "1fr 1fr" }}>
            <DateField label="Start date" value={startDate} onChange={setStartDate} error={!!errors.startsAt} helperText={errors.startsAt} />
            <TextField label="Start time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </Box>
          <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "1fr 1fr" }}>
            <DateField label="End date" value={endDate} onChange={setEndDate} min={startDate || undefined} error={!!errors.endsAt} helperText={errors.endsAt} />
            <TextField label="End time" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </Box>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            While a campaign runs, cashiers cannot give their own discount.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={pending} color="inherit">
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={pending}>
            {pending ? "Saving…" : editing ? "Save changes" : "Create campaign"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

export default function CampaignsClient({ rows, products, now }: { rows: Campaign[]; products: Product[]; now: string }) {
  const router = useRouter();
  // null = closed; { editing: null } = a new campaign.
  const [form, setForm] = useState<{ editing: Campaign | null } | null>(null);
  const [asking, setAsking] = useState<Pending | null>(null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const at = new Date(now);
  const names = new Map(products.map((p) => [p.id, p.name]));

  // A delete can leave the current page past the end.
  const shownPage = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const confirm = ({ kind, campaign }: Pending) =>
    startTransition(async () => {
      const result = await callAction(() => CONFIRM[kind].run(campaign.id));
      toast(result.ok ? { severity: "success", message: `${campaign.name} ${CONFIRM[kind].done}` } : { severity: "error", message: result.error });
      setAsking(null);
      router.refresh();
    });

  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Time-limited discounts that apply automatically at the till."
        actions={
          <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => setForm({ editing: null })}>
            New campaign
          </Button>
        }
      />
      <DataTable<Campaign>
        ariaLabel="Discount campaigns"
        data={rows.slice(shownPage * pageSize, (shownPage + 1) * pageSize)}
        getRowId={(c) => String(c.id)}
        emptyState={
          <EmptyState
            icon={<Percent size={24} />}
            title="No campaigns yet"
            hint="Run a discount for a few days or a few hours, on everything or on chosen items."
            action={
              <Button variant="contained" startIcon={<Plus size={18} />} onClick={() => setForm({ editing: null })}>
                New campaign
              </Button>
            }
          />
        }
        columns={[
          { id: "name", header: "Name", cell: ({ row }) => <Typography sx={{ fontWeight: 700 }}>{row.original.name}</Typography> },
          { id: "off", header: "Discount", cell: ({ row }) => offText(row.original) },
          {
            id: "items",
            header: "Items",
            meta: { hideOnMobile: true },
            cell: ({ row }) => {
              const list = row.original.productIds.map((id) => names.get(id) ?? "Deleted item").join(", ");
              if (!row.original.allProducts) return list;
              return list ? `All items except ${list}` : "All items";
            },
          },
          { id: "from", header: "Starts", meta: { hideOnMobile: true }, cell: ({ row }) => when(row.original.startsAt) },
          { id: "to", header: "Ends", cell: ({ row }) => when(row.original.endsAt) },
          {
            id: "status",
            header: "Status",
            cell: ({ row }) => {
              const s = campaignStatus(row.original, at);
              return <Badge tone={s === "Running" ? "good" : s === "Scheduled" ? "info" : "neutral"}>{s}</Badge>;
            },
          },
          {
            id: "actions",
            header: "",
            meta: { align: "right" },
            cell: ({ row }) => {
              const c = row.original;
              return (
                <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 0.5 }}>
                  {canPlay(c, at) ? (
                    <IconAction
                      title="Start now"
                      label={`Start ${c.name}`}
                      icon={<Play size={17} />}
                      onClick={() => setAsking({ kind: "play", campaign: c })}
                    />
                  ) : null}
                  {canStop(c, at) ? (
                    <IconAction title="Stop" label={`Stop ${c.name}`} icon={<Square size={17} />} onClick={() => setAsking({ kind: "stop", campaign: c })} />
                  ) : null}
                  {canEdit(c, at) ? (
                    <IconAction title="Edit" label={`Edit ${c.name}`} icon={<Pencil size={17} />} onClick={() => setForm({ editing: c })} />
                  ) : null}
                  {canDelete(c, at) ? (
                    <IconAction
                      title="Delete"
                      label={`Delete ${c.name}`}
                      danger
                      icon={<Trash2 size={17} />}
                      onClick={() => setAsking({ kind: "delete", campaign: c })}
                    />
                  ) : null}
                </Box>
              );
            },
          },
        ]}
      />
      <Pager
        total={rows.length}
        page={shownPage + 1}
        pageSize={pageSize}
        onPage={(p) => setPage(p - 1)}
        onPageSize={(n) => {
          setPageSize(n);
          setPage(0);
        }}
      />
      {form ? (
        <CampaignDialog
          key={form.editing?.id ?? "new"}
          editing={form.editing}
          products={products}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            toast({ severity: "success", message: "Campaign saved" });
            router.refresh();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={asking !== null}
        title={asking ? CONFIRM[asking.kind].title : ""}
        message={asking ? `“${asking.campaign.name}” ${CONFIRM[asking.kind].text}` : ""}
        confirmLabel={asking ? CONFIRM[asking.kind].label : ""}
        tone={asking?.kind === "play" ? "default" : "danger"}
        loading={pending}
        onConfirm={() => asking && confirm(asking)}
        onClose={() => setAsking(null)}
      />
    </>
  );
}
