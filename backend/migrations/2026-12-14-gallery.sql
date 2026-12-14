-- 2026-12-14 - the Gallery: an album per event, with photos or videos (Admin Panel > Gallery, the website's header menu "गॅलरी"). Two new tables:
--
--   albums        the name (Marathi + English), its kind (photo | video), 2-3 lines of text, the date of the event, the cover and the words of its address (/gallery/<slug>)
--   album_photos  the items of an album: a photo (or the picture of a video), the video of a video album, 2-3 lines of text (Marathi + English) and the place inside the album
--
-- Nothing has to be done by hand on the live server: every deploy runs `python init_db.py --schema-only` (deploy/docker/deploy-entry.sh, with
-- /opt/lokportal/migrate.env), which creates exactly these tables from schema.sql, and the backend also creates them the first time the gallery is used
-- (database.ensure_gallery_tables). This file is the same change for a database that is updated by hand, for example when that step is skipped:
--
--   mysql -h <DB endpoint> -u <migrate or master user> -p --ssl-ca=/etc/ssl/certs/rds-global-bundle.pem lokmangal_news_portal \
--         < backend/migrations/2026-12-14-gallery.sql
--
-- Safe to run again and again: a table that exists is left alone. No row is changed or deleted. There is no FOREIGN KEY on purpose (the migrate user
-- may not create one): the code deletes the photos of a deleted album. Needs MySQL 8+.

CREATE TABLE IF NOT EXISTS albums (
  id             INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  title          VARCHAR(300)    NOT NULL,
  title_en       VARCHAR(300)    NOT NULL DEFAULT '',
  kind           VARCHAR(10)     NOT NULL DEFAULT 'photo',
  caption        TEXT            NULL,
  caption_en     TEXT            NULL,
  event_date     DATE            NULL,
  cover_id       INT UNSIGNED    NULL,
  slug           VARCHAR(190)    NULL,
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS album_photos (
  id             INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  album_id       INT UNSIGNED    NOT NULL,
  image          VARCHAR(1000)   NOT NULL,
  video_url      VARCHAR(1000)   NOT NULL DEFAULT '',
  caption        TEXT            NULL,
  caption_en     TEXT            NULL,
  sort_order     INT             NULL,
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_album_photos_album (album_id, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('albums', 'album_photos') ORDER BY TABLE_NAME;
