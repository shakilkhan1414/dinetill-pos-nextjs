/**
 * Same handler as /api/reports/[slug], under a path no static sibling can
 * shadow: /api/reports/expenses (the Expenses page CSV), item-sales,
 * employee-performance is a static route that win over [slug], so
 * the generic report page exports those slugs through here.
 */
export { GET } from "../../[slug]/route";
