-- Turso bills a row write per table row and again per index entry. A WITHOUT ROWID table is its own
-- primary key index, so these three, the biggest in the MusicBrainz import, cost one write less a row.
CREATE TABLE `__new_mb_recording_work` (
	`recording_mbid` text NOT NULL,
	`work_mbid` text NOT NULL,
	PRIMARY KEY(`recording_mbid`, `work_mbid`)
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `__new_mb_recording_work` (`recording_mbid`, `work_mbid`) SELECT `recording_mbid`, `work_mbid` FROM `mb_recording_work`;
--> statement-breakpoint
DROP TABLE `mb_recording_work`;
--> statement-breakpoint
ALTER TABLE `__new_mb_recording_work` RENAME TO `mb_recording_work`;
--> statement-breakpoint
CREATE INDEX `mb_recording_work_work_idx` ON `mb_recording_work` (`work_mbid`);
--> statement-breakpoint
CREATE TABLE `__new_mb_recording_credit` (
	`recording_mbid` text NOT NULL,
	`artist_mbid` text NOT NULL,
	`role` text NOT NULL,
	`instrument` text DEFAULT '' NOT NULL,
	PRIMARY KEY(`recording_mbid`, `artist_mbid`, `role`, `instrument`)
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `__new_mb_recording_credit` (`recording_mbid`, `artist_mbid`, `role`, `instrument`) SELECT `recording_mbid`, `artist_mbid`, `role`, `instrument` FROM `mb_recording_credit`;
--> statement-breakpoint
DROP TABLE `mb_recording_credit`;
--> statement-breakpoint
ALTER TABLE `__new_mb_recording_credit` RENAME TO `mb_recording_credit`;
--> statement-breakpoint
CREATE INDEX `mb_recording_credit_artist_idx` ON `mb_recording_credit` (`artist_mbid`);
--> statement-breakpoint
CREATE TABLE `__new_mb_release_track` (
	`release_mbid` text NOT NULL,
	`medium` integer NOT NULL,
	`position` integer NOT NULL,
	`recording_mbid` text NOT NULL,
	`title` text NOT NULL,
	`length` integer,
	PRIMARY KEY(`release_mbid`, `medium`, `position`)
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `__new_mb_release_track` (`release_mbid`, `medium`, `position`, `recording_mbid`, `title`, `length`) SELECT `release_mbid`, `medium`, `position`, `recording_mbid`, `title`, `length` FROM `mb_release_track`;
--> statement-breakpoint
DROP TABLE `mb_release_track`;
--> statement-breakpoint
ALTER TABLE `__new_mb_release_track` RENAME TO `mb_release_track`;
--> statement-breakpoint
CREATE INDEX `mb_release_track_recording_idx` ON `mb_release_track` (`recording_mbid`);
