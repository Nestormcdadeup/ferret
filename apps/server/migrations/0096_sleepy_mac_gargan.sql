CREATE TABLE `guest_link` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	`everything` integer DEFAULT false NOT NULL,
	`location_id` text,
	`item_id` text,
	`on` integer DEFAULT true NOT NULL,
	`token_hash` text NOT NULL,
	`token_sealed` text NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	`last_viewed_at` integer,
	`created_by` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `guest_link_token_idx` ON `guest_link` (`token_hash`);--> statement-breakpoint
CREATE INDEX `guest_link_household_idx` ON `guest_link` (`household_id`);--> statement-breakpoint
ALTER TABLE `item` ADD `hidden_from_guests` integer DEFAULT false NOT NULL;