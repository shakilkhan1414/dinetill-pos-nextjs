-- The receipt logo is now a fixed file in public/brand; shop logo upload is gone.
ALTER TABLE `ShopSettings` DROP COLUMN `logo`;
