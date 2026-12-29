-- Drops the audit log and the old inventory/recipe/stock tables, plus the order/refund columns that served them.
-- Cash movements get their own idempotency key (it used to be looked up in the audit log).


-- DropForeignKey
ALTER TABLE `VariantBranchPrice` DROP FOREIGN KEY `VariantBranchPrice_variantId_fkey`;

-- DropForeignKey
ALTER TABLE `VariantBranchPrice` DROP FOREIGN KEY `VariantBranchPrice_branchId_fkey`;

-- DropForeignKey
ALTER TABLE `Inventory` DROP FOREIGN KEY `Inventory_branchId_fkey`;

-- DropForeignKey
ALTER TABLE `Inventory` DROP FOREIGN KEY `Inventory_ingredientId_fkey`;

-- DropForeignKey
ALTER TABLE `Recipe` DROP FOREIGN KEY `Recipe_variantId_fkey`;

-- DropForeignKey
ALTER TABLE `RecipeIngredient` DROP FOREIGN KEY `RecipeIngredient_recipeId_fkey`;

-- DropForeignKey
ALTER TABLE `RecipeIngredient` DROP FOREIGN KEY `RecipeIngredient_ingredientId_fkey`;

-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_branchId_fkey`;

-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_ingredientId_fkey`;

-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_orderId_fkey`;

-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_refundId_fkey`;

-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_userId_fkey`;

-- DropForeignKey
ALTER TABLE `AuditLog` DROP FOREIGN KEY `AuditLog_branchId_fkey`;

-- DropForeignKey
ALTER TABLE `AuditLog` DROP FOREIGN KEY `AuditLog_userId_fkey`;

-- AlterTable
ALTER TABLE `Order` DROP COLUMN `stockDeductedAt`;

-- AlterTable
ALTER TABLE `Refund` DROP COLUMN `returnToStock`;

-- AlterTable
ALTER TABLE `CashRegisterTransaction` ADD COLUMN `idempotencyKey` VARCHAR(64) NULL;

-- DropTable
DROP TABLE `VariantBranchPrice`;

-- DropTable
DROP TABLE `Ingredient`;

-- DropTable
DROP TABLE `Inventory`;

-- DropTable
DROP TABLE `Recipe`;

-- DropTable
DROP TABLE `RecipeIngredient`;

-- DropTable
DROP TABLE `StockMovement`;

-- DropTable
DROP TABLE `StockRequest`;

-- DropTable
DROP TABLE `AuditLog`;

-- CreateIndex
CREATE UNIQUE INDEX `CashRegisterTransaction_idempotencyKey_key` ON `CashRegisterTransaction`(`idempotencyKey`);


-- Permissions that no longer exist (role grants cascade).
DELETE FROM `Permission` WHERE `key` IN ('audit.view', 'inventory.manage');
