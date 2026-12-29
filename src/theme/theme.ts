import { createTheme } from "@mui/material/styles";
import { ui } from "./tokens";

/** Attribute on <html> that carries the active colour scheme ("light" | "dark"). */
export const COLOR_SCHEME_ATTRIBUTE = "data-theme";

const phone = "@media (max-width:599.95px)";
const touch = "@media (pointer: coarse)";

/**
 * MUI needs real colours for its own contrast maths, so the palette repeats the
 * values of globals.css; everything we style ourselves uses the `ui` tokens.
 */
const theme = createTheme({
  cssVariables: { colorSchemeSelector: COLOR_SCHEME_ATTRIBUTE },
  colorSchemes: {
    light: {
      palette: {
        primary: { main: "#0B7C70", dark: "#075E55", light: "#DDF3EF", contrastText: "#FFFFFF" },
        secondary: { main: "#F58A3C", dark: "#9A4508", light: "#FFEBDC", contrastText: "#2A1204" },
        success: { main: "#1B7F3B" },
        warning: { main: "#8A5A00" },
        error: { main: "#C3352B" },
        info: { main: "#2F5BD0" },
        background: { default: "#F2F5F6", paper: "#FFFFFF" },
        text: { primary: "#0F1B24", secondary: "#55656F" },
        divider: "#DCE4E7",
      },
    },
    dark: {
      palette: {
        primary: { main: "#2CC3AF", dark: "#5AD8C7", light: "#12352F", contrastText: "#04211D" },
        secondary: { main: "#FF9652", dark: "#FFC59B", light: "#3A2415", contrastText: "#2A1204" },
        success: { main: "#6BD68B" },
        warning: { main: "#F3C45A" },
        error: { main: "#FF8A80", contrastText: "#2B0806" },
        info: { main: "#93AEFF" },
        background: { default: "#0C141A", paper: "#131D26" },
        text: { primary: "#E8EFF2", secondary: "#9DB0BB" },
        divider: "#273744",
      },
    },
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: "var(--font-sans), var(--font-bangla), system-ui, -apple-system, 'Segoe UI', sans-serif",
    h1: { fontWeight: 700, letterSpacing: "-0.03em" },
    h2: { fontWeight: 700, letterSpacing: "-0.03em" },
    h3: { fontWeight: 700, letterSpacing: "-0.025em" },
    h4: { fontWeight: 700, letterSpacing: "-0.02em" },
    h5: { fontWeight: 700, letterSpacing: "-0.015em" },
    h6: { fontWeight: 700, letterSpacing: "-0.01em" },
    button: { textTransform: "none", fontWeight: 600, letterSpacing: 0 },
    overline: { fontWeight: 600, letterSpacing: "0.06em", lineHeight: 1.6 },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: { body: { backgroundColor: ui.bg, color: ui.text } },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: 10, minHeight: 40, paddingInline: 16, whiteSpace: "nowrap", [touch]: { minHeight: 44 } },
        sizeSmall: { minHeight: 34, paddingInline: 12, [touch]: { minHeight: 44 } },
        sizeLarge: { minHeight: 50, fontSize: 16, borderRadius: 12 },
        outlined: { borderColor: ui.lineStrong },
      },
    },
    MuiIconButton: {
      styleOverrides: { root: { borderRadius: 10, [touch]: { minWidth: 44, minHeight: 44 } } },
    },
    MuiPaper: {
      styleOverrides: { root: { backgroundImage: "none" }, outlined: { borderColor: ui.line } },
    },
    MuiChip: { styleOverrides: { root: { fontWeight: 600, borderRadius: 8 } } },
    MuiTextField: { defaultProps: { size: "small" } },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 10,
          backgroundColor: ui.surface,
          [touch]: { minHeight: 44 },
          "& .MuiOutlinedInput-notchedOutline": { borderColor: ui.lineStrong },
        },
        // iOS zooms the page when a focused input is under 16px.
        input: { [touch]: { fontSize: 16 } },
      },
    },
    MuiFormHelperText: { styleOverrides: { root: { marginInline: 2 } } },
    // Dialogs are cards on tablets and desktops, and bottom sheets on phones.
    MuiDialog: {
      styleOverrides: {
        container: { [phone]: { alignItems: "flex-end" } },
        paper: {
          borderRadius: 18,
          boxShadow: ui.shadowLg,
          [phone]: {
            margin: 0,
            width: "100%",
            maxWidth: "100% !important",
            maxHeight: "calc(100dvh - 24px)",
            borderRadius: "18px 18px 0 0",
            paddingBottom: "env(safe-area-inset-bottom, 0px)",
          },
        },
      },
    },
    MuiDialogTitle: { styleOverrides: { root: { fontSize: 20, fontWeight: 700, letterSpacing: "-0.015em", padding: "20px 24px 12px" } } },
    MuiDialogContent: { styleOverrides: { root: { [phone]: { paddingInline: 16 } } } },
    MuiDialogActions: {
      styleOverrides: {
        root: { padding: "12px 24px 20px", gap: 8, [phone]: { padding: "12px 16px 16px", "& > .MuiButton-root": { flex: 1 } } },
      },
    },
    MuiDrawer: { styleOverrides: { paper: { backgroundImage: "none" } } },
    MuiMenu: { styleOverrides: { paper: { borderRadius: 12, border: `1px solid ${ui.line}`, boxShadow: ui.shadowMd } } },
    MuiMenuItem: { styleOverrides: { root: { borderRadius: 8, marginInline: 6, [touch]: { minHeight: 46 } } } },
    MuiTableCell: { styleOverrides: { root: { borderColor: ui.line } } },
    MuiAlert: { styleOverrides: { root: { borderRadius: 12, alignItems: "center" } } },
    MuiTooltip: { styleOverrides: { tooltip: { backgroundColor: ui.ink, color: ui.onInk, fontSize: 12.5, borderRadius: 8 } } },
    MuiTab: { styleOverrides: { root: { textTransform: "none", fontWeight: 600, minHeight: 44 } } },
    MuiSkeleton: { defaultProps: { animation: "wave" } },
  },
});

export default theme;
