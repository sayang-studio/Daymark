CREATE TABLE `purchases` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`store` text NOT NULL,
	`order_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`product_id` text NOT NULL,
	`refunded_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchases_order_id_unique` ON `purchases` (`order_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `purchases_token_hash_unique` ON `purchases` (`token_hash`);--> statement-breakpoint
ALTER TABLE `users` ADD `unlocked` text;