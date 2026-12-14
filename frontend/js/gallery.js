/*
 * LOKMANGAL - the Gallery (header menu "गॅलरी").
 *
 *   Photos  (/gallery)         one card per PHOTO ALBUM - an event - with its cover photo, name, date and 2-3 lines of text below it
 *   Videos  (/video)           one card per VIDEO ALBUM the same way. Until the first video album is made it lists "सर्व व्हिडिओ" instead: the
 *                              videos of the Admin Panel (Videos), so the page is never empty
 *   Album   (/gallery/<words>) only the photo cards (or video cards) of one album, each with its own 2-3 lines below it - no heading block over
 *                              them. A tap on a photo opens just that photo in the viewer (arrows, swipe, Esc), a tap on a video plays just that video.
 *
 * The albums are made in the Admin Panel (Gallery). With a backend the website asks GET /api/albums; on a static host (Vercel) it reads
 * js/gallery-data.js, which the backend keeps equal to the Admin Panel. A text is never drawn on a photo: names, dates and captions are below it.
 *
 * Loaded after app.js: it uses its router (navigate, pathForKey, ...), its text helpers and the video player. app.js calls renderGalleryView()
 * for these addresses (renderRoute) and this file draws again when the albums have arrived.
 */
(function () {
  "use strict";

  let albums = staticDataAllowed && Array.isArray(window.GALLERY_DATA) ? window.GALLERY_DATA : [];
  let waiting = true;                         // the backend has not answered yet (an address that names an album waits for it)
  let asked = false;                          // the albums are asked for the first time a Gallery view is drawn (a visitor of the news never loads them)

  // ------------------------------------------------------------------------------------------------ words
  const english = () => getLang() === "en";
  const pick = (row, field) => {
    const other = english() ? String(row[field + "_en"] || "").trim() : "";
    return other || String(row[field] || "");
  };
  const isVideo = (a) => a.kind === "video";                 // (a video album: its items are videos; every other album holds photos)
  const count = (n, video) => (english()
    ? `${n} ${video ? (n === 1 ? "video" : "videos") : (n === 1 ? "photo" : "photos")}`
    : `${toDevanagari(n)} ${video ? "व्हिडिओ" : "फोटो"}`);
  const dayText = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? localizeDates(`${toDevanagari(Number(m[3]))} ${MARATHI_MONTHS[Number(m[2]) - 1]} ${toDevanagari(m[1])}`) : "";
  };
  const pathOf = (key) => pathForKey(key);
  const albumKey = (a) => "album-" + a.slug;
  const albumFor = (slug) => albums.find((a) => a.slug === slug);

  function tabs(active) {
    const tab = (route, icon, label) => `<a class="gallery-tab${active === route ? " active" : ""}" href="${pathOf(route)}" data-route="${route}"${active === route ? ' aria-current="page"' : ""}>
        <i class="${icon}"></i> ${label}</a>`;
    return `<div class="gallery-tabs" role="navigation" aria-label="गॅलरी">${tab("gallery", "fa-regular fa-images", "फोटो")}${tab("videos", "fa-solid fa-film", "व्हिडिओ")}</div>`;
  }

  const note = (html) => `<p class="empty-note" role="status">${html}</p>`;
  const loading = '<i class="fa-solid fa-spinner fa-spin"></i> लोड होत आहे…';

  function frame(container, className, crumbs, inner) {
    container.className = `main-content-box view-gallery-box ${className}`;
    container.innerHTML = `
      <div class="breadcrumb-bar" id="main-breadcrumb">${crumbHTML([{ label: "Home", onclick: "returnToHomeFeed()", route: "" }, ...crumbs])}</div>
      ${inner}`;
  }

  // ------------------------------------------------------------------------------------------------ the albums (Photos and Videos pages)
  function albumCardHTML(a) {
    const video = isVideo(a);
    const title = escText(pick(a, "title"));
    const caption = escText(pick(a, "caption"));
    const cover = (a.cover
      ? `<img src="${escText(a.cover)}" alt="${altText(pick(a, "title"))}" loading="lazy" decoding="async" />`
      : `<span class="gallery-card-empty"><i class="${video ? "fa-solid fa-film" : "fa-regular fa-images"}"></i></span>`)
      + (video ? `<span class="gallery-play" aria-hidden="true"><i class="fa-solid fa-play"></i></span>` : "");
    const meta = [dayText(a.event_date), count(Number(a.photos_count) || (a.photos || []).length, video)].filter(Boolean).join(" • ");
    return `
      <article class="gallery-card">
        <a class="gallery-card-media" href="${pathOf(albumKey(a))}" data-route="${albumKey(a)}" aria-label="${altText(pick(a, "title"))}" tabindex="-1">${cover}</a>
        <div class="gallery-card-body">
          <h2 class="gallery-card-title"><a class="title-link" href="${pathOf(albumKey(a))}" data-route="${albumKey(a)}" data-no-i18n>${title}</a></h2>
          <div class="gallery-card-meta" data-no-i18n>${meta}</div>
          ${caption ? `<p class="gallery-caption" data-no-i18n>${caption}</p>` : ""}
        </div>
      </article>`;
  }

  function renderAlbums(container) {
    const list = albums.filter((a) => !isVideo(a));
    frame(container, "view-gallery-albums", [{ label: "गॅलरी" }, { label: "फोटो" }], `
      <h1 class="gallery-title" id="main-headline-text">फोटो गॅलरी</h1>
      ${tabs("gallery")}
      ${list.length ? `<div class="gallery-grid">${list.map(albumCardHTML).join("")}</div>`
        : note(waiting ? loading : "सध्या एकही अल्बम उपलब्ध नाही.")}`);
  }

  // ------------------------------------------------------------------------------------------------ Videos: the video albums (every video while there is none)
  function videoCardHTML(v) {
    const meta = [v.duration ? `<i class="fa-solid fa-video"></i> ${v.duration}` : "", v.date].filter(Boolean).join(" • ");
    return `
      <article class="gallery-card gallery-video-card" onclick="openVideoModal('${v.id}')">
        <div class="gallery-card-media">
          <img src="${v.thumbnail}" alt="${altText(v.title)}" loading="lazy" decoding="async" />
          <span class="gallery-play" aria-hidden="true"><i class="fa-solid fa-play"></i></span>
        </div>
        <div class="gallery-card-body">
          <h2 class="gallery-card-title"><button type="button" class="gallery-video-open" onclick="event.stopPropagation(); openVideoModal('${v.id}')">${v.title}</button></h2>
          ${meta ? `<div class="gallery-card-meta">${meta}</div>` : ""}
          ${v.description ? `<div class="gallery-caption">${v.description}</div>` : ""}
        </div>
      </article>`;
  }

  function renderVideos(container) {
    const list = albums.filter(isVideo);
    const every = videoPostsData.map(videoView);
    const empty = !list.length && !every.length;
    frame(container, "view-gallery-videos", [{ label: "गॅलरी" }, { label: "व्हिडिओ" }], `
      <h1 class="gallery-title" id="main-headline-text">व्हिडिओ गॅलरी</h1>
      ${tabs("videos")}
      ${list.length ? `<div class="gallery-grid gallery-albums">${list.map(albumCardHTML).join("")}</div>` : ""}
      ${!list.length && every.length ? `<h2 class="gallery-subtitle">सर्व व्हिडिओ</h2>
      <div class="gallery-grid gallery-videos">${every.map(videoCardHTML).join("")}</div>` : ""}
      ${empty ? note(waiting || apiSyncPending ? loading : "सध्या एकही व्हिडिओ उपलब्ध नाही.") : ""}`);
  }

  // ------------------------------------------------------------------------------------------------ one album
  let openAlbum = null;                       // the album whose photos the viewer is showing
  let openAt = 0;

  function photoHTML(p, i, a) {
    const caption = pick(p, "caption");
    return `
      <figure class="gallery-photo">
        <button type="button" class="gallery-photo-media" onclick="openGalleryPhoto('${a.slug}', ${i})" aria-label="${altText(caption || pick(a, "title"))}">
          <img src="${escText(p.image)}" alt="${altText(caption || pick(a, "title"))}" loading="lazy" decoding="async" />
          <span class="gallery-zoom" aria-hidden="true"><i class="fa-solid fa-magnifying-glass-plus"></i></span>
        </button>
        ${caption ? `<figcaption class="gallery-caption" data-no-i18n>${escText(caption)}</figcaption>` : ""}
      </figure>`;
  }

  function videoItemHTML(p, i, a) {
    const caption = pick(p, "caption");
    const label = altText(caption || pick(a, "title"));
    const picture = p.image
      ? `<img src="${escText(p.image)}" alt="${label}" loading="lazy" decoding="async" />`
      : `<span class="gallery-card-empty"><i class="fa-solid fa-film"></i></span>`;
    return `
      <figure class="gallery-photo gallery-video-item">
        <button type="button" class="gallery-photo-media is-video" onclick="openAlbumVideo('${a.slug}', ${i})" aria-label="${label}">
          ${picture}<span class="gallery-play" aria-hidden="true"><i class="fa-solid fa-play"></i></span>
        </button>
        ${caption ? `<figcaption class="gallery-caption" data-no-i18n>${escText(caption)}</figcaption>` : ""}
      </figure>`;
  }

  function renderAlbum(container, slug) {
    const a = albumFor(slug);
    const up = [{ label: "गॅलरी", onclick: "navigate('gallery')", route: "gallery" }];
    if (!a) {
      frame(container, "view-gallery-album", up, `
        <h1 class="gallery-title" id="main-headline-text">फोटो गॅलरी</h1>
        ${tabs("gallery")}
        ${waiting ? note(loading) : note('हा अल्बम सापडला नाही. <a href="' + pathOf("gallery") + '" data-route="gallery">सर्व अल्बम पाहा</a>')}`);
      return;
    }
    const video = isVideo(a);
    const title = pick(a, "title");
    const items = (a.photos || []).filter((p) => (video ? p.video_url : p.image));
    const where = video ? "videos" : "gallery";
    frame(container, `view-gallery-album${video ? " view-gallery-video-album" : ""}`,
      [...up, ...(video ? [{ label: "व्हिडिओ", onclick: "navigate('videos')", route: "videos" }] : []), { label: `<span data-no-i18n>${escText(title)}</span>` }], `
      <h1 class="visually-hidden" id="main-headline-text" data-no-i18n>${escText(title)}</h1>
      ${items.length ? `<div class="gallery-grid gallery-photos">${items.map((p, i) => (video ? videoItemHTML(p, i, a) : photoHTML(p, i, a))).join("")}</div>`
        : note(video ? "या अल्बममध्ये अजून व्हिडिओ नाहीत." : "या अल्बममध्ये अजून फोटो नाहीत.")}
      <p class="gallery-back"><a href="${pathOf(where)}" data-route="${where}"><i class="fa-solid fa-arrow-left"></i> सर्व अल्बम</a></p>`);
  }

  // A video of a video album plays in the same player window as every video of the site - just the video (`bare`: no name, text or buttons under it).
  window.openAlbumVideo = function (slug, index) {
    const a = albumFor(slug);
    const item = a && (a.photos || [])[index];
    if (!item || !item.video_url) return;
    const raw = videoFromRow({
      id: item.id, video_url: item.video_url, title: a.title, title_en: a.title_en, description: item.caption || "", description_en: item.caption_en || "",
      duration_sec: null, created_at: a.event_date ? a.event_date + " 00:00:00" : "", thumbnail: item.image || "", slug: ""
    });
    raw.bare = true;
    openVideoModal(raw);
  };

  // ------------------------------------------------------------------------------------------------ the entry point for app.js
  window.renderGalleryView = function (route) {
    const container = document.getElementById("main-content-container");
    if (!container) return;
    currentView = "gallery";
    currentArticleId = null;
    if (!asked) { asked = true; sync(); }
    if (route.type === "album") renderAlbum(container, route.slug);
    else if (route.type === "videos") renderVideos(container);
    else renderAlbums(container);
  };

  // the words of the view for the title bar / search engines (app.js: renderRoute)
  window.galleryViewInfo = function (route) {
    if (route.type === "album") {
      const a = albumFor(route.slug);
      return a ? { title: pick(a, "title"), description: pick(a, "caption"), image: a.cover || "" } : { title: "फोटो गॅलरी", description: "", image: "" };
    }
    return { title: route.type === "videos" ? "व्हिडिओ गॅलरी" : "फोटो गॅलरी", description: "", image: "" };
  };

  // ------------------------------------------------------------------------------------------------ the photo viewer
  function viewer() { return document.getElementById("photo-viewer-modal"); }

  function drawViewer() {
    const a = openAlbum;
    const modal = viewer();
    if (!a || !modal) return;
    const photos = a.photos || [];
    const p = photos[openAt];
    if (!p) return;
    const caption = pick(p, "caption");
    document.getElementById("photo-viewer-body").innerHTML = `
      <div class="photo-viewer-stage">
        <img src="${escText(p.image)}" alt="${altText(caption || pick(a, "title"))}" decoding="async" />
        ${photos.length > 1 ? `<button type="button" class="photo-viewer-nav photo-viewer-prev" onclick="stepGalleryPhoto(-1)" aria-label="मागील फोटो"><i class="fa-solid fa-chevron-left"></i></button>
        <button type="button" class="photo-viewer-nav photo-viewer-next" onclick="stepGalleryPhoto(1)" aria-label="पुढील फोटो"><i class="fa-solid fa-chevron-right"></i></button>` : ""}
      </div>`;
    [photos[openAt + 1], photos[openAt - 1]].forEach((next) => { if (next) new Image().src = next.image; });      // (the next photo is ready when it is asked for)
  }

  window.openGalleryPhoto = function (slug, index) {
    const a = albumFor(slug);
    const modal = viewer();
    if (!a || !modal || !(a.photos || [])[index]) return;
    openAlbum = a;
    openAt = index;
    drawViewer();
    showModal(modal);
  };

  window.stepGalleryPhoto = function (by) {
    if (!openAlbum) return;
    const total = (openAlbum.photos || []).length;
    openAt = (openAt + by + total) % total;
    drawViewer();
  };

  document.addEventListener("keydown", (e) => {
    const modal = viewer();
    if (!modal || !modal.classList.contains("active")) return;
    if (e.key === "ArrowLeft") stepGalleryPhoto(-1);
    else if (e.key === "ArrowRight") stepGalleryPhoto(1);
  });

  (function swipe() {                                        // a finger moved sideways over the photo = the next / the previous one
    let x0 = null, y0 = 0;
    document.addEventListener("touchstart", (e) => {
      const stage = e.target.closest && e.target.closest(".photo-viewer-stage");
      x0 = stage && e.touches.length === 1 ? e.touches[0].clientX : null;
      y0 = stage && e.touches.length === 1 ? e.touches[0].clientY : 0;
    }, { passive: true });
    document.addEventListener("touchend", (e) => {
      if (x0 === null) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - x0, dy = t.clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) stepGalleryPhoto(dx < 0 ? 1 : -1);
    }, { passive: true });
  })();

  // ------------------------------------------------------------------------------------------------ the albums from the backend
  function onGalleryView() {
    const r = typeof routeFromLocation === "function" ? routeFromLocation() : null;
    return !!r && (r.type === "gallery" || r.type === "album" || r.type === "videos");
  }

  async function sync() {
    try {
      const data = await apiJson("/api/albums");
      if (data && data.success && Array.isArray(data.albums)) albums = data.albums;       // (an EMPTY list counts: every album deleted in the Admin Panel leaves the website)
    } catch (e) { /* the albums of js/gallery-data.js stay */ }
    waiting = false;
    if (onGalleryView()) renderRoute({ scroll: false });
  }
})();
