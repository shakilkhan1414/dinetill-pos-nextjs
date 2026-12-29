-- Kitchen notes on order items are gone (the order-level note stays).
ALTER TABLE `OrderItem` DROP COLUMN `note`;
