/** Rows-per-page value behind the "All" option of admin tables: shows every row up to this cap. */
export const ALL_PAGE_SIZE = 5000;

/** MUI TablePagination options: 25 / 50 / 100 plus "All". */
export const PAGE_SIZE_OPTIONS = [25, 50, 100, { value: ALL_PAGE_SIZE, label: "All" }];
