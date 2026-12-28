CREATE TABLE `bambuddy_connection` (
	`household_id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`web_url` text,
	`key_sealed` text NOT NULL,
	`allow_local` integer DEFAULT false NOT NULL,
	`last_sync_at` integer,
	`last_error` text,
	`failing_since` integer,
	`created_by` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `bambuddy_printer` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`remote_id` integer NOT NULL,
	`name` text NOT NULL,
	`model` text,
	`item_id` text,
	`gone_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bambuddy_printer_household_remote` ON `bambuddy_printer` (`household_id`,`remote_id`);--> statement-breakpoint
CREATE INDEX `bambuddy_printer_item_idx` ON `bambuddy_printer` (`item_id`);--> statement-breakpoint
CREATE TABLE `filament_spool` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`remote_key` text NOT NULL,
	`brand` text,
	`material` text NOT NULL,
	`color` text,
	`color_hex` text,
	`grams_full` integer NOT NULL,
	`grams_left` integer NOT NULL,
	`printer_remote_id` integer,
	`item_id` text,
	`dismissed_at` integer,
	`gone_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `item`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `filament_spool_household_key` ON `filament_spool` (`household_id`,`remote_key`);--> statement-breakpoint
CREATE INDEX `filament_spool_item_idx` ON `filament_spool` (`item_id`);