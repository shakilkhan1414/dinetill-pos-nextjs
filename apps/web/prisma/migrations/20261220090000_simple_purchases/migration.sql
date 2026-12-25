-- Purchases become a simple ingredient list (item, quantity, unit, price): no suppliers, no stock.
-- The few old inventory-era purchases are cleared first (they had ingredient/supplier links).
UPDATE `CashRegisterTransaction` SET `purchaseId` = NULL WHERE `purchaseId` IS NOT NULL;
UPDATE `StockMovement` SET `purchaseId` = NULL WHERE `purchaseId` IS NOT NULL;
DELETE FROM `PurchaseItem`;
DELETE FROM `Purchase`;


-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_purchaseId_fkey`;

-- DropForeignKey
ALTER TABLE `Purchase` DROP FOREIGN KEY `Purchase_supplierId_fkey`;

-- DropForeignKey
ALTER TABLE `Purchase` DROP FOREIGN KEY `Purchase_voidedById_fkey`;

-- DropForeignKey
ALTER TABLE `PurchaseItem` DROP FOREIGN KEY `PurchaseItem_ingredientId_fkey`;

-- DropIndex
DROP INDEX `StockMovement_purchaseId_idx` ON `StockMovement`;

-- DropIndex
DROP INDEX `Purchase_supplierId_idx` ON `Purchase`;

-- DropIndex
DROP INDEX `PurchaseItem_ingredientId_idx` ON `PurchaseItem`;

-- AlterTable
ALTER TABLE `StockMovement` DROP COLUMN `purchaseId`;

-- AlterTable
ALTER TABLE `Purchase` DROP COLUMN `attachment`,
    DROP COLUMN `invoiceRef`,
    DROP COLUMN `paidAmount`,
    DROP COLUMN `status`,
    DROP COLUMN `supplierId`,
    DROP COLUMN `voidReason`,
    DROP COLUMN `voidedAt`,
    DROP COLUMN `voidedById`,
    ADD COLUMN `deletedAt` DATETIME(3) NULL,
    MODIFY `purchaseDate` DATE NOT NULL,
    MODIFY `paymentMethod` ENUM('CASH', 'CARD', 'BKASH', 'NAGAD', 'ROCKET') NOT NULL DEFAULT 'CASH',
    MODIFY `note` VARCHAR(500) NULL;

-- AlterTable
ALTER TABLE `PurchaseItem` DROP COLUMN `ingredientId`,
    DROP COLUMN `unitCost`,
    DROP COLUMN `updatedAt`,
    ADD COLUMN `name` VARCHAR(120) NOT NULL,
    ADD COLUMN `unit` VARCHAR(20) NOT NULL,
    ADD COLUMN `unitPrice` DECIMAL(12, 2) NOT NULL,
    MODIFY `quantity` DECIMAL(12, 3) NOT NULL;

-- DropTable
DROP TABLE `Supplier`;

-- CreateIndex
CREATE INDEX `PurchaseItem_name_idx` ON `PurchaseItem`(`name`);


-- The Purchases menu permission (idempotent; the seed also creates it) and grant it to the owner role.
INSERT IGNORE INTO `Permission` (`key`, `updatedAt`) VALUES ('purchases.manage', NOW(3));
INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionId`)
  SELECT r.`id`, p.`id` FROM `Role` r JOIN `Permission` p ON p.`key` = 'purchases.manage' WHERE r.`name` = 'SUPER_ADMIN';
