"""The Gallery: an album per event with photos (captions of 2-3 lines), the Admin API, the page of an album, the sitemap."""
import json
import re
import xml.etree.ElementTree as ET

import pytest

import config
import indexnow
import sanitize
import seo

SITE = "https://www.example.org"
SM = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
SHELL = """<!DOCTYPE html>
<html lang="mr" dir="ltr">
<head>
  <base href="/" />
  <!--seo:start-->
  <title>Home title</title>
  <!--seo:end-->
</head>
<body><div id="main-content-container"><!--ssr:start--><h1>seed story</h1><!--ssr:end--></div></body>
</html>
"""
PHOTO = "assets/images/gallery-photo_1790000000000_abc123.jpg"


@pytest.fixture(autouse=True)
def site(monkeypatch):
    monkeypatch.setattr(config, "SITE_URL", SITE)
    monkeypatch.setattr(config, "PRETTY_URLS", True)
    monkeypatch.setattr(config, "INDEXNOW_KEY", "")
    monkeypatch.setattr(seo, "shell_html", lambda: SHELL)


# ---------------------------------------------------------------------------------------------------- cleaning
def test_captions_are_plain_text_of_a_few_lines():
    assert sanitize.caption("  पहिली ओळ  \r\n\r\n\r\n\r\n दुसरी ओळ\r\nतिसरी ") == "पहिली ओळ\n\nदुसरी ओळ\nतिसरी"
    assert sanitize.caption('<b>ठळक</b><script>alert(1)</script> & "q"') == 'ठळक & "q"'
    assert sanitize.caption(None) == ""
    with pytest.raises(sanitize.ValidationError):
        sanitize.caption("x" * (sanitize.CAPTION_MAX + 1))


def test_album_and_photo_requests():
    assert sanitize.album({"title": " <i>शिवजयंती</i> ", "caption": "ओळ १\nओळ २", "event_date": "2026-12-14T10:00", "cover_id": "7"}, creating=True) == \
        {"kind": "photo", "title": "शिवजयंती", "caption": "ओळ १\nओळ २", "event_date": "2026-12-14", "cover_id": 7}
    assert sanitize.album({"event_date": "", "cover_id": ""}, creating=False) == {"event_date": "", "cover_id": None}
    for bad in ({}, {"title": "  "}, {"title": "x", "event_date": "14/12/2026"}):
        with pytest.raises(sanitize.ValidationError):
            sanitize.album(bad, creating=True)
    assert sanitize.photo({"image": PHOTO, "caption": "फोटो", "sort_order": "2"}, creating=True) == {"image": PHOTO, "caption": "फोटो", "sort_order": 2}
    for bad in ({}, {"image": "javascript:alert(1)"}, {"image": "http://x.example/a.jpg"}):
        with pytest.raises(sanitize.ValidationError):
            sanitize.photo(bad, creating=True)


def test_a_video_album_and_its_videos_are_checked():
    assert sanitize.album({"title": "x", "kind": "video"}, creating=True)["kind"] == "video"
    with pytest.raises(sanitize.ValidationError):
        sanitize.album({"title": "x", "kind": "movie"}, creating=True)
    assert "kind" not in sanitize.album({"title": "x", "kind": "video"}, creating=False)                      # (an album keeps its kind)
    thumb = "https://img.youtube.com/vi/abcdefghijk/hqdefault.jpg"
    assert sanitize.photo({"video_url": " https://youtu.be/abcdefghijk ", "caption": "ओळ"}, creating=True, kind="video") == \
        {"video_url": "https://www.youtube.com/watch?v=abcdefghijk", "image": thumb, "caption": "ओळ"}              # (a YouTube video brings its own picture)
    assert sanitize.photo({"video_url": "https://m.youtube.com/watch?v=abcdefghijk&t=5s", "image": PHOTO}, creating=True, kind="video")["image"] == PHOTO
    assert sanitize.photo({"video_url": "https://media.example.org/videos/a.mp4"}, creating=True, kind="video") == {"video_url": "https://media.example.org/videos/a.mp4", "image": ""}
    assert sanitize.photo({"video_url": "assets/videos/a_1790000000000_abc123.mp4", "image": PHOTO}, creating=True, kind="video")["video_url"] == "assets/videos/a_1790000000000_abc123.mp4"
    assert sanitize.photo({"caption": "नवे"}, creating=False, kind="video") == {"caption": "नवे"}                # (an edit of the text only)
    for bad in ({}, {"image": PHOTO}, {"video_url": "javascript:alert(1)"}, {"video_url": "ftp://x.example/a.mp4"}, {"video_url": "https://e.example/a.mp4", "image": "http://x.example/a.jpg"}):
        with pytest.raises(sanitize.ValidationError):
            sanitize.photo(bad, creating=True, kind="video")
    assert sanitize.photo({"image": PHOTO, "video_url": "https://x.example/v.mp4"}, creating=True) == {"image": PHOTO}      # (a photo album has no videos)


# ---------------------------------------------------------------------------------------------------- the Admin API
def test_the_admin_makes_an_album_with_photos(client, admin, db):
    made = client.post("/api/albums", headers=admin, json={"title": "शिवजयंती सोहळा", "title_en": "Shivjayanti Celebration", "caption": "ओळ १\nओळ २\nओळ ३",
                                                          "event_date": "2026-02-19"})
    assert made.status_code == 201
    album = made.get_json()["album"]
    assert album["title"] == "शिवजयंती सोहळा" and album["caption"] == "ओळ १\nओळ २\nओळ ३" and album["event_date"] == "2026-02-19" and album["photos"] == []
    added = client.post(f"/api/albums/{album['id']}/photos", headers=admin,
                        json={"photos": [{"image": PHOTO, "caption": "मिरवणूक"}, {"image": PHOTO.replace("abc", "def"), "caption": "भाषण", "caption_en": "Speech"}]})
    assert added.status_code == 201
    photos = added.get_json()["album"]["photos"]
    assert [p["caption"] for p in photos] == ["मिरवणूक", "भाषण"] and [p["sort_order"] for p in photos] == [1, 2]
    assert added.get_json()["album"]["photos_count"] == 2 and added.get_json()["album"]["cover"] == PHOTO                    # (the first photo until another is chosen)
    # the public list
    listed = client.get("/api/albums").get_json()
    assert listed["count"] == 1 and listed["albums"][0]["photos"][1]["caption_en"] == "Speech" and "X-Robots-Tag" in client.get("/api/albums").headers


def test_an_album_takes_a_hundred_photos_at_once_or_in_batches(client, admin, db):
    one = lambda n: {"image": PHOTO.replace("abc", f"p{n:03d}"), "caption": f"फोटो {n}"}                 # noqa: E731
    # 100 in one request (the limit), 101 are too many
    album = client.post("/api/albums", headers=admin, json={"title": "मोठा अल्बम"}).get_json()["album"]
    url = f"/api/albums/{album['id']}/photos"
    assert client.post(url, headers=admin, json={"photos": [one(n) for n in range(1, 102)]}).status_code == 400
    assert db.get_album(album["id"])["photos_count"] == 0                                                  # (a refused request puts nothing in)
    added = client.post(url, headers=admin, json={"photos": [one(n) for n in range(1, 101)]})
    assert added.status_code == 201
    got = added.get_json()["album"]
    assert got["photos_count"] == 100 and [p["sort_order"] for p in got["photos"]] == list(range(1, 101))
    assert [p["caption"] for p in got["photos"]] == [f"फोटो {n}" for n in range(1, 101)]
    # the Admin Panel sends them 20 at a time: the same album, the same order
    other = client.post("/api/albums", headers=admin, json={"title": "वीस वीस"}).get_json()["album"]
    for start in range(0, 100, 20):
        batch = client.post(f"/api/albums/{other['id']}/photos", headers=admin, json={"photos": [one(n) for n in range(start + 1, start + 21)]})
        assert batch.status_code == 201 and batch.get_json()["album"]["photos_count"] == start + 20
    same = db.get_album(other["id"])
    assert [p["caption"] for p in same["photos"]] == [f"फोटो {n}" for n in range(1, 101)] and [p["sort_order"] for p in same["photos"]] == list(range(1, 101))
    assert same["cover"] == one(1)["image"]                                                                # (the first photo until another is chosen)


def test_an_album_holds_four_hundred_photos_and_no_more(client, admin, db):
    one = lambda n: {"image": PHOTO.replace("abc", f"q{n:03d}"), "caption": f"फोटो {n}"}                 # noqa: E731
    # the Admin Panel sends them 40 at a time: 10 requests fill an album, the order is kept
    album = client.post("/api/albums", headers=admin, json={"title": "चारशे फोटो"}).get_json()["album"]
    url = f"/api/albums/{album['id']}/photos"
    for start in range(0, 400, 40):
        batch = client.post(url, headers=admin, json={"photos": [one(n) for n in range(start + 1, start + 41)]})
        assert batch.status_code == 201 and batch.get_json()["album"]["photos_count"] == start + 40
    full = db.get_album(album["id"])
    assert full["photos_count"] == 400 and [p["sort_order"] for p in full["photos"]] == list(range(1, 401))
    assert [p["caption"] for p in full["photos"]] == [f"फोटो {n}" for n in range(1, 401)]
    # a 401st is refused, and nothing changes
    more = client.post(url, headers=admin, json=one(401))
    assert more.status_code == 400 and "400" in more.get_json()["error"]
    assert db.get_album(album["id"])["photos_count"] == 400
    # a request that would go past the limit puts in nothing at all (not even the photos that would still fit)
    nearly = client.post("/api/albums", headers=admin, json={"title": "जवळजवळ भरलेला"}).get_json()["album"]
    near = f"/api/albums/{nearly['id']}/photos"
    for start, size in ((0, 100), (100, 100), (200, 100), (300, 90)):
        assert client.post(near, headers=admin, json={"photos": [one(n) for n in range(start + 1, start + size + 1)]}).status_code == 201
    over = client.post(near, headers=admin, json={"photos": [one(n) for n in range(391, 402)]})          # 11 more: 401 in all
    assert over.status_code == 400 and db.get_album(nearly["id"])["photos_count"] == 390
    assert client.post(near, headers=admin, json={"photos": [one(n) for n in range(391, 401)]}).status_code == 201
    assert db.get_album(nearly["id"])["photos_count"] == 400


def test_a_photo_is_changed_moved_made_the_cover_and_deleted(client, admin, db):
    album = client.post("/api/albums", headers=admin, json={"title": "अल्बम"}).get_json()["album"]
    client.post(f"/api/albums/{album['id']}/photos", headers=admin, json={"photos": [{"image": PHOTO.replace("abc", n), "caption": n} for n in ("one", "two", "three")]})
    ids = [p["id"] for p in db.get_album(album["id"])["photos"]]
    url = f"/api/albums/{album['id']}/photos/{ids[2]}"
    changed = client.put(url, headers=admin, json={"caption": "नवे\nशब्द", "sort_order": 1}).get_json()["album"]
    assert [p["caption"] for p in changed["photos"]] == ["नवे\nशब्द", "one", "two"] and [p["sort_order"] for p in changed["photos"]] == [1, 2, 3]
    cover = client.put(f"/api/albums/{album['id']}", headers=admin, json={"cover_id": ids[1]}).get_json()["album"]
    assert cover["cover"] == PHOTO.replace("abc", "two")
    assert client.put(f"/api/albums/{album['id']}", headers=admin, json={"cover_id": 999}).status_code == 400                 # (not a photo of this album)
    deleted = client.delete(f"/api/albums/{album['id']}/photos/{ids[1]}", headers=admin).get_json()["album"]
    assert [p["caption"] for p in deleted["photos"]] == ["नवे\nशब्द", "one"] and deleted["cover"] == PHOTO.replace("abc", "three")        # (the cover is the first photo again)
    assert client.delete(f"/api/albums/{album['id']}/photos/{ids[1]}", headers=admin).status_code == 404
    assert client.put(f"/api/albums/{album['id']}/photos/999", headers=admin, json={"caption": "x"}).status_code == 404


def test_deleting_an_album_deletes_its_photos_and_only_the_pictures_it_alone_used(client, admin, db, local_storage):
    from conftest import JPEG
    names = []
    for n in ("a", "b"):
        uploaded = client.post("/api/upload/image", headers=admin, data={"file": (__import__("io").BytesIO(JPEG), f"gallery-photo.jpg")}, content_type="multipart/form-data").get_json()
        names.append(uploaded["url"])
    assert all(n.startswith("assets/images/gallery-photo_") for n in names)
    album = client.post("/api/albums", headers=admin, json={"title": "अल्बम"}).get_json()["album"]
    client.post(f"/api/albums/{album['id']}/photos", headers=admin, json={"photos": [{"image": u} for u in names]})
    other = client.post("/api/albums", headers=admin, json={"title": "दुसरा"}).get_json()["album"]
    client.post(f"/api/albums/{other['id']}/photos", headers=admin, json={"image": names[1]})                            # (the same picture in another album)
    files = lambda: sorted(p.name for p in (local_storage / "images").glob("gallery-photo_*"))        # noqa: E731
    assert len(files()) == 2
    deleted = client.delete(f"/api/albums/{album['id']}", headers=admin).get_json()
    assert deleted["success"] and deleted["files_removed"] == 1 and files() == [names[1].split("/")[-1]]                  # (the shared one stays)
    assert client.get(f"/api/albums/{album['id']}").status_code == 404 and client.delete(f"/api/albums/{album['id']}", headers=admin).status_code == 404
    # taking back an upload that was never added
    assert client.delete("/api/upload/gallery", headers=admin, json={"url": names[1]}).get_json()["removed"] is False       # (still used)
    assert client.delete("/api/upload/gallery", headers=admin, json={"url": "assets/images/other.jpg"}).status_code == 400


def test_a_video_album_with_links_and_uploaded_files(client, admin, db, local_storage):
    from conftest import JPEG, MP4
    import io
    album = client.post("/api/albums", headers=admin, json={"title": "विवाह सोहळा", "kind": "video", "caption": "ओळ १\nओळ २"}).get_json()["album"]
    assert album["kind"] == "video" and album["photos"] == []
    assert client.put(f"/api/albums/{album['id']}", headers=admin, json={"kind": "photo", "caption": "बदल"}).get_json()["album"]["kind"] == "video"       # (never changed)
    assert client.post(f"/api/albums/{album['id']}/photos", headers=admin, json={"image": PHOTO}).status_code == 400                      # (a video album takes videos)
    assert client.post(f"/api/albums/{album['id']}/photos", headers=admin, json={"video_url": "not a link"}).status_code == 400
    link = client.post(f"/api/albums/{album['id']}/photos", headers=admin, json={"video_url": "https://youtu.be/abcdefghijk", "caption": "मिरवणूक"})
    assert link.status_code == 201
    first = link.get_json()["album"]["photos"][0]
    assert first["video_url"] == "https://www.youtube.com/watch?v=abcdefghijk" and first["image"] == "https://img.youtube.com/vi/abcdefghijk/hqdefault.jpg"
    video = client.post("/api/upload/video", headers=admin, data={"file": (io.BytesIO(MP4), "clip.mp4")}, content_type="multipart/form-data").get_json()
    poster = client.post("/api/upload/image", headers=admin, data={"file": (io.BytesIO(JPEG), "gallery-photo.jpg")}, content_type="multipart/form-data").get_json()
    assert video["url"].startswith("assets/videos/") and poster["url"].startswith("assets/images/gallery-photo_")
    made = client.post(f"/api/albums/{album['id']}/photos", headers=admin, json={"video_url": video["url"], "image": poster["url"], "caption": "भाषण\nदुसरी ओळ"}).get_json()["album"]
    assert [p["caption"] for p in made["photos"]] == ["मिरवणूक", "भाषण\nदुसरी ओळ"] and made["photos_count"] == 2 and made["cover"] == first["image"]
    files = lambda: sorted(p.name for folder in ("videos", "images") for p in (local_storage / folder).glob("*") if p.is_file())        # noqa: E731
    assert len(files()) == 2
    second = made["photos"][1]
    gone = client.delete(f"/api/albums/{album['id']}/photos/{second['id']}", headers=admin).get_json()
    assert gone["files_removed"] == 2 and files() == []                                                          # (the uploaded video and its picture both go)
    assert client.delete(f"/api/albums/{album['id']}", headers=admin).get_json()["files_removed"] == 0          # (a YouTube video has no file of ours)


def test_only_the_admin_changes_the_gallery(client, db):
    for method, path in (("post", "/api/albums"), ("put", "/api/albums/1"), ("delete", "/api/albums/1"), ("post", "/api/albums/1/photos"),
                         ("put", "/api/albums/1/photos/1"), ("delete", "/api/albums/1/photos/1"), ("delete", "/api/upload/gallery")):
        assert getattr(client, method)(path, json={}).status_code == 401, path
    assert client.get("/api/albums").status_code == 200


def test_bad_requests_are_refused(client, admin, db):
    assert client.post("/api/albums", headers=admin, json={"caption": "x"}).status_code == 400
    assert client.post("/api/albums", headers=admin, json={"title": "x", "event_date": "soon"}).status_code == 400
    album = client.post("/api/albums", headers=admin, json={"title": "x"}).get_json()["album"]
    assert client.post(f"/api/albums/{album['id']}/photos", headers=admin, json={"photos": []}).status_code == 400
    assert client.post(f"/api/albums/{album['id']}/photos", headers=admin, json={"image": "http://x.example/a.jpg"}).status_code == 400
    assert client.post("/api/albums/999/photos", headers=admin, json={"image": PHOTO}).status_code == 404


# ---------------------------------------------------------------------------------------------------- the website's pages
def album(db, id=1, slug="shivjayanti", **fields):
    db.albums[id] = {"id": id, "slug": slug, "title": "शिवजयंती", "title_en": "Shivjayanti", "caption": "ओळ १\nओळ २", "caption_en": "Line 1\nLine 2",
                     "event_date": "2026-02-19", "cover_id": None, "created_at": "2026-12-14 06:30:00", **fields}
    return db.albums[id]


def photos(db, album_id=1, count=2):
    for n in range(1, count + 1):
        db.photos[100 * album_id + n] = {"id": 100 * album_id + n, "album_id": album_id, "image": f"https://media.example.org/images/p{n}.jpg", "caption": f"फोटो {n} <b>",
                                         "caption_en": f"Photo {n}", "sort_order": n}


def test_page_of_an_album_has_its_name_caption_cover_and_photos(client, db):
    album(db)
    photos(db)
    reply = client.get("/api/page/gallery/shivjayanti")
    page = reply.get_data(as_text=True)
    assert reply.status_code == 200 and "<title>शिवजयंती | लोकमंगल न्यूज पोर्टल</title>" in page and "Home title" not in page and "seed story" not in page
    assert f'<link rel="canonical" href="{SITE}/gallery/shivjayanti" />' in page and 'content="ओळ १ ओळ २"' in page
    assert '<meta property="og:image" content="https://media.example.org/images/p1.jpg" />' in page
    assert '<figure><img src="https://media.example.org/images/p2.jpg"' in page and "<figcaption>फोटो 2 &lt;b&gt;</figcaption>" in page
    data = json.loads(re.search(r'id="ld-view">(.*?)</script>', page, re.S).group(1))[0]
    assert data["@type"] == "ImageGallery" and len(data["associatedMedia"]) == 2 and data["dateCreated"].startswith("2026-02-19")
    english = client.get("/api/page/gallery/shivjayanti?lang=en").get_data(as_text=True)
    assert "<title>Shivjayanti | Lokmangal News Portal</title>" in english and "Photo 2" in english
    assert client.get("/api/page/gallery/Shivjayanti").status_code == 301 and client.get("/api/page/gallery/nothing").status_code == 404


def test_page_of_a_video_album(client, db):
    album(db, kind="video", title="विवाह सोहळा", title_en="Wedding")
    db.photos[1] = {"id": 1, "album_id": 1, "image": "https://img.youtube.com/vi/abcdefghijk/hqdefault.jpg", "video_url": "https://www.youtube.com/watch?v=abcdefghijk",
                    "caption": "मिरवणूक <b>", "caption_en": "Procession", "sort_order": 1}
    db.photos[2] = {"id": 2, "album_id": 1, "image": "", "video_url": "https://media.example.org/videos/a.mp4", "caption": "", "caption_en": "", "sort_order": 2}
    page = client.get("/api/page/gallery/shivjayanti").get_data(as_text=True)
    assert "<title>विवाह सोहळा | लोकमंगल न्यूज पोर्टल</title>" in page and '<meta property="og:image" content="https://img.youtube.com/vi/abcdefghijk/hqdefault.jpg" />' in page
    assert '<a href="https://www.youtube.com/watch?v=abcdefghijk"><img src="https://img.youtube.com/vi/abcdefghijk/hqdefault.jpg"' in page and "<figcaption>मिरवणूक &lt;b&gt;</figcaption>" in page
    assert '<a href="https://media.example.org/videos/a.mp4">' in page
    data = json.loads(re.search(r'id="ld-view">(.*?)</script>', page, re.S).group(1))[0]
    assert data["@type"] == "CollectionPage" and [p["@type"] for p in data["hasPart"]] == ["VideoObject", "VideoObject"]
    assert data["hasPart"][0]["embedUrl"] == "https://www.youtube.com/embed/abcdefghijk" and data["hasPart"][1]["contentUrl"] == "https://media.example.org/videos/a.mp4"
    assert data["hasPart"][0]["uploadDate"].startswith("2026-02-19") and data["hasPart"][0]["name"] == "मिरवणूक <b>"
    assert "Procession" in client.get("/api/page/gallery/shivjayanti?lang=en").get_data(as_text=True)


def test_the_gallery_and_video_pages_have_their_own_preview(client, db):
    page = client.get("/api/page/gallery").get_data(as_text=True)
    assert "<title>फोटो गॅलरी | " in page and f'rel="canonical" href="{SITE}/gallery"' in page
    page = client.get("/api/page/video?lang=en").get_data(as_text=True)
    assert "<title>Video Gallery | " in page and f'rel="canonical" href="{SITE}/video?lang=en"'.split("?")[0] in page


def test_nothing_in_an_album_can_break_out_of_the_page(client, db):
    album(db, title='</title><script>alert(1)</script>"', caption='<img src=x onerror=alert(2)>')
    db.photos[1] = {"id": 1, "album_id": 1, "image": 'https://e.example/a.jpg"><script>alert(3)</script>', "caption": '"><svg onload=alert(4)>', "caption_en": "", "sort_order": 1}
    page = client.get("/api/page/gallery/shivjayanti").get_data(as_text=True)
    assert page.count("<script") == 1 and "<img src=x" not in page and "<svg" not in page and page.count("<title>") == 1          # (only the structured data's script; all text escaped)


def test_albums_are_in_the_sitemap(client, db):
    album(db)
    photos(db)
    album(db, 2, "no-photos", event_date="")
    album(db, 3, "wedding-videos", kind="video")
    locs = [u.find(SM + "loc").text for u in ET.fromstring(client.get("/api/sitemap.xml").data).findall(SM + "url")]
    assert f"{SITE}/gallery" in locs and f"{SITE}/gallery/shivjayanti" in locs and f"{SITE}/gallery/no-photos" in locs and f"{SITE}/gallery/wedding-videos" in locs
    assert f"{SITE}/video" in locs                                                                               # (a video album makes the Videos page worth listing)


def test_a_saved_album_is_told_to_the_search_engines(client, admin, db, monkeypatch):
    told = []
    monkeypatch.setattr(config, "INDEXNOW_KEY", "k" * 32)
    monkeypatch.setattr(indexnow, "submit", lambda urls: told.append(list(urls)) or list(urls))
    made = client.post("/api/albums", headers=admin, json={"title": "नवा"}).get_json()["album"]
    assert told[-1] == [f"{SITE}/gallery/{made['slug']}", f"{SITE}/gallery"]
    client.delete(f"/api/albums/{made['id']}", headers=admin)
    assert told[-1] == [f"{SITE}/gallery/{made['slug']}", f"{SITE}/gallery"]
