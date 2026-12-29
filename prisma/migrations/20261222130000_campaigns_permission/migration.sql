-- Separate permission for discount campaigns, given to the admin and the manager.
INSERT IGNORE INTO `Permission` (`key`, `updatedAt`) VALUES ('campaigns.manage', CURRENT_TIMESTAMP(3));

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionId`)
  SELECT r.`id`, p.`id` FROM `Role` r
  JOIN `Permission` p ON p.`key` = 'campaigns.manage'
  WHERE r.`name` IN ('SUPER_ADMIN', 'MANAGER');
