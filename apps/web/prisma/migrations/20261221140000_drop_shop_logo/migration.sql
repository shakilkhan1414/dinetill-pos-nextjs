-- The receipt logo is now a fixed file (public/brand/momobucks-logo.png); shop logo upload is gone.
ALTER TABLE `ShopSettings` DROP COLUMN `logo`;
