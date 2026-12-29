-- Start/end of day at the POS: the cash drawer day is required again (opening cash in the morning,
-- counted cash at night; expected cash is worked out from the day's cash sales, refunds, purchases and expenses).
ALTER TABLE `ShopSettings` MODIFY `requireRegisterSession` BOOLEAN NOT NULL DEFAULT true;
UPDATE `ShopSettings` SET `requireRegisterSession` = true;

-- Managers can see and close the day too (idempotent).
INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionId`)
  SELECT r.`id`, p.`id` FROM `Role` r JOIN `Permission` p ON p.`key` = 'register.manage' WHERE r.`name` = 'MANAGER';
