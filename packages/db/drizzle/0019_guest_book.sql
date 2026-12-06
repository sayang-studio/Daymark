CREATE TABLE `guest_posts` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`deck_id` text NOT NULL,
	`event_id` text NOT NULL,
	`user_id` text NOT NULL,
	`text` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`decided_at` integer,
	`decided_by` text,
	FOREIGN KEY (`deck_id`) REFERENCES `decks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `guest_posts_deck` ON `guest_posts` (`deck_id`,`status`);--> statement-breakpoint
CREATE INDEX `guest_posts_event` ON `guest_posts` (`event_id`,`status`);--> statement-breakpoint
CREATE INDEX `guest_posts_user` ON `guest_posts` (`user_id`);--> statement-breakpoint
CREATE TABLE `reactions` (
	`event_id` text NOT NULL,
	`deck_id` text NOT NULL,
	`user_id` text NOT NULL,
	`reaction` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`event_id`, `user_id`),
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`deck_id`) REFERENCES `decks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reactions_deck` ON `reactions` (`deck_id`);--> statement-breakpoint
ALTER TABLE `decks` ADD `guest_book` text;