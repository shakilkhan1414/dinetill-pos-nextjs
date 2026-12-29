-- New shops start with the DineTill invoice prefix; existing shops keep the prefix they saved.
ALTER TABLE `ShopSettings` ALTER COLUMN `invoicePrefix` SET DEFAULT 'DT';
