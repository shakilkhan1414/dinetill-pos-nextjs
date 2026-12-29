"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import FormHelperText from "@mui/material/FormHelperText";
import Typography from "@mui/material/Typography";
import { ImagePlus, Trash2 } from "lucide-react";
import { ui } from "@/theme/tokens";

export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const IMAGE_ERROR = "Image must be JPG, PNG or WebP under 2 MB";

/** Pending image change: a new file, an explicit removal, or neither (keep current). */
export type ImageValue = { file: File | null; remove: boolean };
export const EMPTY_IMAGE: ImageValue = { file: null, remove: false };

export type ImageFieldProps = {
  label?: string;
  /** Image currently stored (e.g. `/media/categories/…`), or null. */
  currentUrl: string | null;
  value: ImageValue;
  onChange: (value: ImageValue) => void;
  /** Server-side error for the image field. */
  error?: string;
  disabled?: boolean;
  /** `contain` shows the whole image (logos); `cover` fills the square (photos). */
  fit?: "cover" | "contain";
};

/** Image picker with preview, client-side type/size checks, and remove. The server re-validates. */
export default function ImageField({ label = "Image", currentUrl, value, onChange, error, disabled, fit = "cover" }: ImageFieldProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const objectUrl = useMemo(() => (value.file ? URL.createObjectURL(value.file) : null), [value.file]);
  useEffect(() => () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }, [objectUrl]);

  const preview = objectUrl ?? (value.remove ? null : currentUrl);
  const shownError = localError ?? error;

  function pick(file: File | undefined) {
    if (!file) return;
    if (!IMAGE_ACCEPT.split(",").includes(file.type) || file.size > IMAGE_MAX_BYTES) {
      setLocalError(IMAGE_ERROR);
      return;
    }
    setLocalError(null);
    onChange({ file, remove: false });
  }

  return (
    <Box>
      <Typography component="label" htmlFor={inputId} sx={{ display: "block", fontWeight: 600, fontSize: 14, mb: 1 }}>
        {label}
      </Typography>
      <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
        <Box
          sx={{
            width: 88,
            height: 88,
            flexShrink: 0,
            borderRadius: "14px",
            border: `1px dashed ${shownError ? ui.primary : ui.line}`,
            bgcolor: ui.sunken,
            display: "grid",
            placeItems: "center",
            overflow: "hidden",
            color: "text.secondary",
          }}
        >
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element -- local /media and blob: previews
            <img src={preview} alt="" style={{ width: "100%", height: "100%", objectFit: fit }} />
          ) : (
            <ImagePlus size={26} aria-hidden />
          )}
        </Box>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1, alignItems: "flex-start" }}>
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={IMAGE_ACCEPT}
            hidden
            disabled={disabled}
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button
            size="small"
            variant="outlined"
            disabled={disabled}
            startIcon={<ImagePlus size={16} />}
            onClick={() => inputRef.current?.click()}
          >
            {preview ? "Replace image" : "Upload image"}
          </Button>
          {preview ? (
            <Button
              size="small"
              color="inherit"
              disabled={disabled}
              startIcon={<Trash2 size={16} />}
              onClick={() => {
                setLocalError(null);
                onChange({ file: null, remove: currentUrl !== null });
              }}
            >
              Remove
            </Button>
          ) : null}
        </Box>
      </Box>
      <FormHelperText error={!!shownError} sx={{ mx: 0 }}>
        {shownError ?? "JPG, PNG or WebP, up to 2 MB."}
      </FormHelperText>
    </Box>
  );
}
