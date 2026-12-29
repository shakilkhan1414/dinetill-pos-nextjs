import { createTheme } from "@mui/material/styles";

/** Brand tokens (global constraints). Extra shades are derived for UI chrome. */
export const brand = {
  red: "#B23A28",
  redDark: "#8E2C1E",
  saffron: "#E8A33D",
  cream: "#FBF6EE",
  creamDeep: "#F3E9D9",
  charcoal: "#2B2523",
  muted: "#6F625C",
  line: "#E9DDCB",
} as const;

const display = "var(--font-display), Georgia, serif";

const theme = createTheme({
  cssVariables: true,
  palette: {
    primary: { main: brand.red, dark: brand.redDark },
    secondary: { main: brand.saffron },
    background: { default: brand.cream, paper: "#FFFFFF" },
    text: { primary: brand.charcoal, secondary: brand.muted },
    divider: brand.line,
  },
  shape: { borderRadius: 14 },
  typography: {
    fontFamily: "var(--font-jakarta), system-ui, sans-serif",
    h1: { fontFamily: display, fontWeight: 600 },
    h2: { fontFamily: display, fontWeight: 600 },
    h3: { fontFamily: display, fontWeight: 600 },
    h4: { fontFamily: display, fontWeight: 600 },
    h5: { fontFamily: display, fontWeight: 600 },
    button: { textTransform: "none", fontWeight: 700, letterSpacing: 0.2 },
    overline: { fontWeight: 700, letterSpacing: "0.14em" },
  },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { borderRadius: 12 } },
    },
    MuiPaper: {
      styleOverrides: { outlined: { borderColor: brand.line } },
    },
    MuiChip: {
      styleOverrides: { root: { fontWeight: 600 } },
    },
    // Pages give some TextFields a white background on the wrapper itself; round it like the input so no square white corners show.
    MuiTextField: {
      styleOverrides: { root: { borderRadius: 12 } },
    },
    MuiOutlinedInput: {
      styleOverrides: { root: { borderRadius: 12, backgroundColor: "#FFFFFF" } },
    },
  },
});

export default theme;
