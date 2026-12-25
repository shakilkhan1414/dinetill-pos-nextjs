import pkg from "../../package.json";

/** The web app's version (apps/web/package.json), shown by /api/health. */
export const APP_VERSION: string = pkg.version;
