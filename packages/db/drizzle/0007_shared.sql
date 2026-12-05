CREATE TABLE `deck_members` (
	`deck_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`deck_id`, `user_id`),
	FOREIGN KEY (`deck_id`) REFERENCES `decks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `deck_members_user` ON `deck_members` (`user_id`,`position`);--> statement-breakpoint
-- Every existing deck's maker becomes its owner member, keeping their dashboard order.
INSERT INTO `deck_members` (`deck_id`, `user_id`, `role`, `position`, `created_at`) SELECT `id`, `owner_id`, 'owner', `position`, `created_at` FROM `decks`;--> statement-breakpoint
DROP INDEX `decks_owner`;--> statement-breakpoint
CREATE INDEX `decks_owner` ON `decks` (`owner_id`);--> statement-breakpoint
ALTER TABLE `decks` DROP COLUMN `position`;--> statement-breakpoint
ALTER TABLE `events` ADD `version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `invites` ADD `deck_id` text REFERENCES decks(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `invites` ADD `deck_role` text;--> statement-breakpoint
CREATE INDEX `invites_deck` ON `invites` (`deck_id`);--> statement-breakpoint
ALTER TABLE `webhooks` ADD `set_by` text REFERENCES users(id) ON DELETE set null;--> statement-breakpoint
UPDATE `webhooks` SET `set_by` = (SELECT `owner_id` FROM `decks` WHERE `decks`.`id` = `webhooks`.`deck_id`);