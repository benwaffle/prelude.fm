-- Fewer billed writes per crawled track: indexes nothing needs, and the key stored twice.
DROP INDEX `match_queue_status_idx`;--> statement-breakpoint
DROP INDEX `match_queue_pipeline_outcome_idx`;--> statement-breakpoint
DROP INDEX `track_recording_matched_by_idx`;--> statement-breakpoint
CREATE TABLE `__new_track_artists` (
	`spotify_track_id` text NOT NULL,
	`spotify_artist_id` text NOT NULL,
	PRIMARY KEY(`spotify_track_id`, `spotify_artist_id`),
	FOREIGN KEY (`spotify_track_id`) REFERENCES `spotify_track`(`spotify_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`spotify_artist_id`) REFERENCES `spotify_artist`(`spotify_id`) ON UPDATE no action ON DELETE no action
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `__new_track_artists` (`spotify_track_id`, `spotify_artist_id`) SELECT `spotify_track_id`, `spotify_artist_id` FROM `track_artists`;
--> statement-breakpoint
DROP TABLE `track_artists`;
--> statement-breakpoint
ALTER TABLE `__new_track_artists` RENAME TO `track_artists`;
