-- Removes the manager discount PIN and the shop-wide discount maximum.
-- Each cashier's own limit (Employee.maxDiscountPercent) stays.
ALTER TABLE `Order` DROP FOREIGN KEY `Order_discountApprovedById_fkey`;

ALTER TABLE `Order` DROP COLUMN `discountApprovedById`;

ALTER TABLE `User` DROP COLUMN `pinHash`;

ALTER TABLE `ShopSettings` DROP COLUMN `maxDiscountPercent`;
