-- Only the cashier sells: the manager (like the owner) no longer holds pos.sell.
DELETE rp FROM `RolePermission` rp
  JOIN `Role` r ON r.`id` = rp.`roleId`
  JOIN `Permission` p ON p.`id` = rp.`permissionId`
  WHERE r.`name` = 'MANAGER' AND p.`key` = 'pos.sell';
