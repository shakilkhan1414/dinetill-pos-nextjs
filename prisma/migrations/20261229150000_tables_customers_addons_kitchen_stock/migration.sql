-- AlterTable
ALTER TABLE `ProductVariant` ADD COLUMN `lowStockAt` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `stockQty` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `trackStock` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `Order` ADD COLUMN `customerId` INTEGER NULL,
    ADD COLUMN `customerPhone` VARCHAR(20) NULL,
    ADD COLUMN `deliveryAddress` VARCHAR(500) NULL,
    ADD COLUMN `deliveryCharge` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `kitchenStatus` ENUM('NEW', 'PREPARING', 'READY', 'DONE') NOT NULL DEFAULT 'NEW',
    ADD COLUMN `serviceCharge` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `tableId` INTEGER NULL,
    MODIFY `orderType` ENUM('DINE_IN', 'TAKEAWAY', 'DELIVERY') NOT NULL DEFAULT 'DINE_IN';

-- AlterTable
ALTER TABLE `OrderItem` ADD COLUMN `kitchenDoneAt` DATETIME(3) NULL,
    ADD COLUMN `modifiers` JSON NULL,
    ADD COLUMN `note` VARCHAR(200) NULL;

-- AlterTable
ALTER TABLE `ShopSettings` ADD COLUMN `deliveryCharge` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `serviceChargeRate` DECIMAL(5, 2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE `StockMovement` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `branchId` INTEGER NOT NULL,
    `variantId` INTEGER NOT NULL,
    `type` ENUM('SALE', 'RETURN', 'RECEIVE', 'WASTE', 'ADJUST') NOT NULL,
    `quantity` INTEGER NOT NULL,
    `balance` INTEGER NOT NULL,
    `orderId` INTEGER NULL,
    `note` VARCHAR(200) NULL,
    `idempotencyKey` VARCHAR(64) NULL,
    `userId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `StockMovement_idempotencyKey_key`(`idempotencyKey`),
    INDEX `StockMovement_variantId_createdAt_idx`(`variantId`, `createdAt`),
    INDEX `StockMovement_branchId_createdAt_idx`(`branchId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModifierGroup` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(60) NOT NULL,
    `minSelect` INTEGER NOT NULL DEFAULT 0,
    `maxSelect` INTEGER NOT NULL DEFAULT 1,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ModifierGroup_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModifierOption` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `groupId` INTEGER NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `price` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ModifierOption_groupId_name_key`(`groupId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProductModifierGroup` (
    `productId` INTEGER NOT NULL,
    `groupId` INTEGER NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,

    INDEX `ProductModifierGroup_groupId_idx`(`groupId`),
    PRIMARY KEY (`productId`, `groupId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DiningTable` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `branchId` INTEGER NOT NULL,
    `name` VARCHAR(20) NOT NULL,
    `area` VARCHAR(40) NOT NULL DEFAULT 'Main hall',
    `seats` INTEGER NOT NULL DEFAULT 4,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `DiningTable_branchId_name_key`(`branchId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Customer` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `branchId` INTEGER NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `address` VARCHAR(500) NULL,
    `note` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Customer_branchId_name_idx`(`branchId`, `name`),
    UNIQUE INDEX `Customer_branchId_phone_key`(`branchId`, `phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Order_branchId_kitchenStatus_createdAt_idx` ON `Order`(`branchId`, `kitchenStatus`, `createdAt`);

-- CreateIndex
CREATE INDEX `Order_tableId_idx` ON `Order`(`tableId`);

-- CreateIndex
CREATE INDEX `Order_customerId_completedAt_idx` ON `Order`(`customerId`, `completedAt`);

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `ProductVariant`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ModifierOption` ADD CONSTRAINT `ModifierOption_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `ModifierGroup`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductModifierGroup` ADD CONSTRAINT `ProductModifierGroup_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductModifierGroup` ADD CONSTRAINT `ProductModifierGroup_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `ModifierGroup`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DiningTable` ADD CONSTRAINT `DiningTable_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Customer` ADD CONSTRAINT `Customer_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_tableId_fkey` FOREIGN KEY (`tableId`) REFERENCES `DiningTable`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `Customer`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;


-- Orders from before the kitchen display never went through it: keep them off the board.
UPDATE `Order` SET `kitchenStatus` = 'DONE';

-- New permissions, granted to the roles that need them (existing grants are left alone).
INSERT IGNORE INTO `Permission` (`key`, `updatedAt`) VALUES
  ('kitchen.view', NOW(3)),
  ('tables.manage', NOW(3)),
  ('customers.manage', NOW(3)),
  ('stock.manage', NOW(3));

INSERT IGNORE INTO `Role` (`name`, `description`, `isSystem`, `updatedAt`)
  SELECT 'KITCHEN', 'Cooks from the kitchen display', true, NOW(3) FROM DUAL
  WHERE EXISTS (SELECT 1 FROM `Role` WHERE `name` = 'SUPER_ADMIN');

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionId`)
  SELECT r.`id`, p.`id` FROM `Role` r JOIN `Permission` p
  WHERE (r.`name` IN ('SUPER_ADMIN', 'MANAGER') AND p.`key` IN ('kitchen.view', 'tables.manage', 'customers.manage', 'stock.manage'))
     OR (r.`name` = 'KITCHEN' AND p.`key` = 'kitchen.view');
