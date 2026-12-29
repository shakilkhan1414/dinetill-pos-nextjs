"use client";

import type { Ref } from "react";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import type { SxProps, Theme } from "@mui/material/styles";
import { Search, X } from "lucide-react";

/** Search box with a magnifier and a clear button. */
export default function SearchField({
  value,
  onChange,
  placeholder,
  ariaLabel = placeholder,
  inputRef,
  onEnter,
  sx,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
  inputRef?: Ref<HTMLInputElement>;
  onEnter?: () => void;
  sx?: SxProps<Theme>;
}) {
  return (
    <TextField
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && onEnter) {
          e.preventDefault();
          onEnter();
        }
      }}
      placeholder={placeholder}
      inputRef={inputRef}
      sx={[{ width: { xs: "100%", sm: 280 }, "& input::-webkit-search-cancel-button": { display: "none" } }, ...(Array.isArray(sx) ? sx : [sx])]}
      slotProps={{
        htmlInput: { "aria-label": ariaLabel, autoComplete: "off", maxLength: 80, enterKeyHint: "search" },
        input: {
          startAdornment: (
            <InputAdornment position="start">
              <Search size={18} />
            </InputAdornment>
          ),
          endAdornment: value ? (
            <InputAdornment position="end">
              <IconButton size="small" edge="end" aria-label="Clear search" onClick={() => onChange("")}>
                <X size={16} />
              </IconButton>
            </InputAdornment>
          ) : null,
        },
      }}
    />
  );
}
