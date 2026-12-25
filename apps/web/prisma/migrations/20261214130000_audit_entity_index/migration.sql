-- Phase 9 / T4: the audit filter options group the branch's rows by entity;
-- with entity in the scope index that grouping is index-only too (the
-- previous index made it read every row). Created before the old index is
-- dropped so AuditLog.branchId's foreign key always has an index.
CREATE INDEX `AuditLog_branchId_action_entity_userId_createdAt_idx` ON `AuditLog`(`branchId`, `action`, `entity`, `userId`, `createdAt`);
DROP INDEX `AuditLog_branchId_action_userId_createdAt_idx` ON `AuditLog`;
