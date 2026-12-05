ALTER TABLE `decks` ADD `after_day` text DEFAULT 'keep' NOT NULL;--> statement-breakpoint
ALTER TABLE `decks` ADD `archived_at` integer;--> statement-breakpoint
ALTER TABLE `decks` ADD `archive_link` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `memory` text;--> statement-breakpoint
ALTER TABLE `images` ADD `album` integer DEFAULT false NOT NULL;