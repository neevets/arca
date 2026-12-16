CREATE TABLE `accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`is_liquid` integer DEFAULT true NOT NULL,
	`color` text DEFAULT 'slate' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT "accounts_type_ck" CHECK("accounts"."type" IN ('checking','cash','savings','deposit','other')),
	CONSTRAINT "accounts_name_ck" CHECK(length(trim("accounts"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE `attachments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`transaction_id` integer NOT NULL,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`data` blob NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `attachments_transaction_idx` ON `attachments` (`transaction_id`);--> statement-breakpoint
CREATE TABLE `budgets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`category_id` integer NOT NULL,
	`month` text NOT NULL,
	`amount_cents` integer,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "budgets_amount_ck" CHECK("budgets"."amount_cents" IS NULL OR "budgets"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budgets_category_month_uq` ON `budgets` (`category_id`,`month`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`parent_id` integer,
	`is_essential` integer DEFAULT false NOT NULL,
	`color` text DEFAULT 'slate' NOT NULL,
	`icon` text DEFAULT 'tag' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	`system_key` text,
	FOREIGN KEY (`parent_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "categories_kind_ck" CHECK("categories"."kind" IN ('income','expense'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_system_key_uq` ON `categories` (`system_key`);--> statement-breakpoint
CREATE INDEX `categories_parent_idx` ON `categories` (`parent_id`);--> statement-breakpoint
CREATE TABLE `debt_payments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`debt_id` integer NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`principal_cents` integer NOT NULL,
	`interest_cents` integer NOT NULL,
	`transaction_id` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`debt_id`) REFERENCES `debts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "debt_payments_amount_ck" CHECK("debt_payments"."amount_cents" > 0),
	CONSTRAINT "debt_payments_split_ck" CHECK("debt_payments"."principal_cents" >= 0 AND "debt_payments"."interest_cents" >= 0 AND "debt_payments"."principal_cents" + "debt_payments"."interest_cents" = "debt_payments"."amount_cents")
);
--> statement-breakpoint
CREATE INDEX `debt_payments_debt_idx` ON `debt_payments` (`debt_id`,`date`);--> statement-breakpoint
CREATE TABLE `debts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`lender` text,
	`kind` text NOT NULL,
	`initial_balance_cents` integer NOT NULL,
	`interest_rate_bps` integer DEFAULT 0 NOT NULL,
	`monthly_payment_cents` integer DEFAULT 0 NOT NULL,
	`start_date` text NOT NULL,
	`due_day` integer DEFAULT 1 NOT NULL,
	`account_id` integer,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`paid_off_at` text,
	`archived_at` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "debts_balance_ck" CHECK("debts"."initial_balance_cents" > 0),
	CONSTRAINT "debts_rate_ck" CHECK("debts"."interest_rate_bps" >= 0 AND "debts"."interest_rate_bps" <= 10000),
	CONSTRAINT "debts_payment_ck" CHECK("debts"."monthly_payment_cents" >= 0),
	CONSTRAINT "debts_due_day_ck" CHECK("debts"."due_day" BETWEEN 1 AND 31)
);
--> statement-breakpoint
CREATE TABLE `pot_movements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`pot_id` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`date` text NOT NULL,
	`note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`pot_id`) REFERENCES `pots`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "pot_movements_amount_ck" CHECK("pot_movements"."amount_cents" <> 0)
);
--> statement-breakpoint
CREATE INDEX `pot_movements_pot_idx` ON `pot_movements` (`pot_id`,`date`);--> statement-breakpoint
CREATE TABLE `pots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`target_cents` integer,
	`target_date` text,
	`planned_monthly_cents` integer,
	`account_id` integer,
	`color` text DEFAULT 'emerald' NOT NULL,
	`icon` text DEFAULT 'piggy-bank' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`completed_at` text,
	`archived_at` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "pots_kind_ck" CHECK("pots"."kind" IN ('emergency','goal')),
	CONSTRAINT "pots_target_ck" CHECK("pots"."target_cents" IS NULL OR "pots"."target_cents" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pots_single_emergency_uq` ON `pots` (`kind`) WHERE "pots"."kind" = 'emergency';--> statement-breakpoint
CREATE TABLE `recurring_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`account_id` integer NOT NULL,
	`category_id` integer,
	`frequency` text NOT NULL,
	`interval` integer DEFAULT 1 NOT NULL,
	`start_date` text NOT NULL,
	`next_due_date` text NOT NULL,
	`end_date` text,
	`is_bill` integer DEFAULT false NOT NULL,
	`bill_type` text,
	`auto_register` integer DEFAULT false NOT NULL,
	`notes` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "recurring_amount_ck" CHECK("recurring_items"."amount_cents" > 0),
	CONSTRAINT "recurring_interval_ck" CHECK("recurring_items"."interval" >= 1),
	CONSTRAINT "recurring_kind_ck" CHECK("recurring_items"."kind" IN ('income','expense')),
	CONSTRAINT "recurring_frequency_ck" CHECK("recurring_items"."frequency" IN ('weekly','monthly','quarterly','yearly'))
);
--> statement-breakpoint
CREATE INDEX `recurring_next_due_idx` ON `recurring_items` (`next_due_date`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`kind` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`date` text NOT NULL,
	`category_id` integer,
	`description` text DEFAULT '' NOT NULL,
	`notes` text,
	`transfer_id` text,
	`adjustment_reason` text,
	`recurring_id` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`recurring_id`) REFERENCES `recurring_items`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "transactions_kind_amount_ck" CHECK(("transactions"."kind" = 'income' AND "transactions"."amount_cents" > 0)
       OR ("transactions"."kind" = 'expense' AND "transactions"."amount_cents" < 0)
       OR ("transactions"."kind" = 'transfer' AND "transactions"."amount_cents" <> 0 AND "transactions"."transfer_id" IS NOT NULL)
       OR ("transactions"."kind" = 'adjustment' AND "transactions"."amount_cents" <> 0 AND "transactions"."adjustment_reason" IS NOT NULL)
       OR ("transactions"."kind" = 'opening'))
);
--> statement-breakpoint
CREATE INDEX `transactions_account_date_idx` ON `transactions` (`account_id`,`date`);--> statement-breakpoint
CREATE INDEX `transactions_date_idx` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `transactions_category_idx` ON `transactions` (`category_id`);--> statement-breakpoint
CREATE INDEX `transactions_transfer_idx` ON `transactions` (`transfer_id`);