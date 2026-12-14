/**
 * LOKMANGAL ADMIN PANEL — GALLERY
 * Sidebar > "गॅलरी": the owner makes an ALBUM for an event - a PHOTO album or a VIDEO album - with a name, a date and 2-3 lines of text, and puts items
 * in it: photos (many at once) or videos (a YouTube link, the link of a video file, or a video file), each with its own 2-3 lines of text. Albums and
 * items can be changed and deleted; an item can be moved up / down or made the cover. The website's Gallery (header menu "गॅलरी" > फोटो / व्हिडिओ) shows the
 * albums, newest event first; the text is shown BELOW the album's cover / the item.
 *
 * Uses the helpers of admin.js (apiFetch, API_BASE, SITE_BASE, appState, showToast, escapeHtml, msg, setFormLang, updateLangDots, sidebarLang,
 * formatAssetUrl, getToken, signedOut), admin-videos.js (videoSize, VIDEO_MONTHS_MR, VIDEO_DEV_DIGITS, VIDEO_EXTENSIONS, readVideoLink, probeVideo,
 * YOUTUBE_RE) and admin-ads.js (prepareAdImage: a big photo is drawn smaller in the browser before it is uploaded) - this file is loaded after them.
 *  - Texts are saved with the Save button: the album's own, the items' changed texts, and the new items (uploaded one by one with a progress bar;
 *    new photos are put into the album 40 at a time, and a photo that fails because of the network is sent again). An album holds up to 400 items.
 *  - Deleting an item, moving it and choosing the cover happen at once (they are asked for by their own buttons).
 *  - An uploaded picture is named gallery-photo_<time>_<code>.jpg: only such pictures (and uploaded video files nobody else uses) are ever deleted
 *    again by the backend.
 */

const GALLERY_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
const GALLERY_MAX_PHOTOS = 400;                 // the most an album holds (the saved ones + the ones chosen in the form); the backend refuses more
const GALLERY_BATCH = 40;                       // new photos go up one by one but are put into the album 40 at a time: one request, one redraw, one search-engine ping for 40
const GALLERY_DRAW_EVERY = 50;                  // while a pile of photos is made ready the list is drawn again after every 50 (drawing 400 rows takes a moment)
const GALLERY_RETRIES = 2;                      // a photo that did not go up because the network broke or the server was busy is sent again this many times

// the working state of the open form
const albumForm = {
  id: null,           // the album being changed (null = a new one that is not saved yet)
  kind: 'photo',      // 'photo' | 'video': what the album holds (chosen when it is made, never changed)
  photos: [],         // the saved items: { id, image, video_url, caption, caption_en, _orig: { caption, caption_en } }
  pending: [],        // items chosen in this form, uploaded when it is saved: { key, kind, blob | file | link, poster, url, name, caption, caption_en }
  coverId: null,
  saving: false,
  preparing: false,   // photos that were just chosen are still being made smaller (the form cannot be saved meanwhile)
  run: 0,             // goes up when the form is opened / closed / changes its type: work that began for an earlier state stops
  overall: null,      // while many photos go up in one save: { done, total } (the progress bar then shows how far the whole save is)
  cancelled: false,
  xhr: null,
  counter: 0
};

const albumEl = (id) => document.getElementById(id);
const albumIsVideo = (a) => !!a && a.kind === 'video';

// ------------------------------------------------------------------------------------------------ the list
async function fetchGallery() {
  try {
    const res = await apiFetch('/api/albums');
    const data = await res.json();
    if (data.success && Array.isArray(data.albums)) {
      appState.albums = data.albums;
      appState.albumsLoaded = true;
      appState.albumsFailed = false;
    } else {
      appState.albumsFailed = true;
    }
  } catch (err) {
    console.error('Error fetching albums:', err);
    appState.albumsFailed = true;
  }
  renderGalleryTable();
  updateBadgeCounts();
}

// "१९ फेब्रुवारी २०२६" from the day of an event (admin-i18n.js shows it as "19 February 2026" in English)
function albumDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${Number(m[3])} ${VIDEO_MONTHS_MR[Number(m[2]) - 1]} ${m[1]}`.replace(/\d/g, (x) => VIDEO_DEV_DIGITS[x]) : '—';
}

function renderGalleryTable() {
  const tbody = albumEl('gallery-table-body');
  if (!tbody) return;
  if (!appState.albumsLoaded) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 30px;">${appState.albumsFailed
      ? 'अल्बमची यादी लोड झाली नाही — बॅकएंड तपासा आणि "पुन्हा तपासा" दाबा.' : 'लोड होत आहे...'}</td></tr>`;
    return;
  }
  const list = appState.albums || [];
  if (!list.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 36px; color: var(--text-muted);">
          <i class="fa-regular fa-images" style="font-size: 1.8rem; margin-bottom: 8px; display: block;"></i>
          अजून एकही अल्बम नाही.
        </td>
      </tr>`;
    return;
  }
  tbody.innerHTML = list.map((a) => {
    const video = albumIsVideo(a);
    const thumb = a.cover
      ? `<img src="${escapeHtml(formatAssetUrl(a.cover))}" class="table-thumb album-table-thumb" alt="" data-no-i18n>`
      : `<div class="table-thumb album-table-thumb video-thumb-empty"><i class="fa-${video ? 'solid fa-film' : 'regular fa-images'}"></i></div>`;
    const live = a.slug ? `${SITE_BASE}/gallery/${encodeURIComponent(a.slug)}` : '';
    return `
      <tr>
        <td><div class="ad-thumb-wrap">${thumb}${video ? '<span class="video-thumb-play"><i class="fa-solid fa-play"></i></span>' : ''}</div></td>
        <td>
          <div style="font-weight: 600; color: var(--text-primary);" data-no-i18n>${escapeHtml(a.title)}${a.title_en ? ' <span class="lang-badge" title="English आवृत्ती आहे">EN</span>' : ''}</div>
          ${a.caption ? `<div class="album-table-caption" data-no-i18n>${escapeHtml(a.caption)}</div>` : ''}
        </td>
        <td><span class="ad-type-badge${video ? ' is-video' : ''}"><i class="${video ? 'fa-solid fa-film' : 'fa-regular fa-image'}"></i> <span>${video ? 'व्हिडिओ' : 'फोटो'}</span></span></td>
        <td style="font-size: 0.85rem;" data-no-i18n>${a.photos_count || 0}</td>
        <td style="font-size: 0.85rem;">${albumDay(a.event_date)}</td>
        <td>
          <div class="table-actions">
            ${live ? `<a href="${escapeHtml(live)}" target="_blank" rel="noopener" class="action-btn" title="वेबसाईटवर अल्बम पहा"><i class="fa-regular fa-eye"></i></a>` : ''}
            <button class="action-btn" title="अल्बम संपादित करा" onclick="openEditAlbumModal(${a.id})">
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            <button class="action-btn delete-btn" title="अल्बम हटवा" onclick="confirmDeleteAlbum(${a.id})">
              <i class="fa-regular fa-trash-can"></i>
            </button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

// ------------------------------------------------------------------------------------------------ the form
function releasePending() {
  albumForm.pending.forEach((p) => { if (p.url && p.url.startsWith('blob:')) URL.revokeObjectURL(p.url); });
  albumForm.pending = [];
}

function resetAlbumForm() {
  releasePending();
  albumForm.photos = [];
  albumForm.coverId = null;
  albumForm.saving = false;
  albumForm.preparing = false;
  albumForm.overall = null;
  albumForm.run++;                                  // (whatever still runs for the form that is closed stops)
  albumForm.cancelled = false;
  albumForm.xhr = null;
  albumEl('album-progress').hidden = true;
  albumEl('album-progress-bar').style.width = '0%';
  albumEl('album-video-link').value = '';
}

// photos that are still being made ready for the form stop (its type was changed)
function stopPreparing() {
  albumForm.run++;
  albumForm.preparing = false;
  if (!albumForm.saving) albumEl('album-progress').hidden = true;
}

// the type switch, the pane for the kind of items, the words "फोटो" / "व्हिडिओ"
function syncAlbumKind() {
  const video = albumForm.kind === 'video';
  document.querySelectorAll('#album-modal .ad-type-opt').forEach((b) => {
    const on = b.dataset.kind === albumForm.kind;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    b.disabled = albumForm.id !== null && !on;                  // (an album that exists keeps its kind)
  });
  albumEl('album-type-note').hidden = albumForm.id === null;
  albumEl('album-pane-photo').hidden = video;
  albumEl('album-pane-video').hidden = !video;
  albumEl('album-items-label').textContent = video ? 'व्हिडिओ' : 'फोटो';
  albumEl('album-video-limit').textContent = `MP4 किंवा WebM • कमाल मर्यादा ${appState.maxVideoMb} MB`;
}

function setAlbumKind(kind) {
  if (albumForm.id !== null || albumForm.saving || (kind === 'video') === (albumForm.kind === 'video')) return;
  if (albumForm.pending.length && !confirm(msg('फॉर्ममध्ये निवडलेले फोटो / व्हिडिओ काढले जातील. पुढे जायचे का?', 'The photos / videos chosen in the form will be taken out. Go on?'))) return;
  releasePending();
  stopPreparing();
  albumForm.kind = kind === 'video' ? 'video' : 'photo';
  syncAlbumKind();
  renderAlbumPhotos();
}

function setAlbumFormMode(id) {
  albumForm.id = id;
  setFormLang('album-modal', sidebarLang());
  albumEl('album-modal-title').innerHTML = id !== null
    ? '<i class="fa-solid fa-pen-to-square"></i> अल्बम संपादित करा'
    : '<i class="fa-regular fa-images"></i> नवीन अल्बम तयार करा';
  albumEl('btn-save-album').innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> अल्बम जतन करा';
  syncAlbumKind();
}

function openNewAlbumModal() {
  if (!appState.albumsLoaded) {
    showToast('अल्बमची यादी अजून लोड झाली नाही — बॅकएंड तपासा आणि "पुन्हा तपासा" दाबा.', 'error');
    return;
  }
  resetAlbumForm();
  albumForm.kind = 'photo';
  setAlbumFormMode(null);
  ['form-album-title', 'form-album-title-en', 'form-album-caption', 'form-album-caption-en', 'form-album-date'].forEach((id) => { albumEl(id).value = ''; });
  renderAlbumPhotos();
  updateLangDots(albumEl('album-modal'));
  albumEl('album-modal').classList.add('open');
}

function openEditAlbumModal(id) {
  const a = (appState.albums || []).find((x) => Number(x.id) === Number(id));
  if (!a) return;
  resetAlbumForm();
  albumForm.kind = albumIsVideo(a) ? 'video' : 'photo';
  setAlbumFormMode(a.id);
  albumEl('form-album-title').value = a.title || '';
  albumEl('form-album-title-en').value = a.title_en || '';
  albumEl('form-album-caption').value = a.caption || '';
  albumEl('form-album-caption-en').value = a.caption_en || '';
  albumEl('form-album-date').value = a.event_date || '';
  adoptAlbum(a);
  updateLangDots(albumEl('album-modal'));
  albumEl('album-modal').classList.add('open');
}

function closeAlbumModal() {
  if (albumForm.saving && !confirm(msg('फाईल्स अजून अपलोड होत आहेत. थांबवायचे का?', 'The files are still uploading. Stop it?'))) return;
  if (albumForm.saving) albumForm.cancelled = true;
  if (albumForm.xhr) {
    try { albumForm.xhr.abort(); } catch (e) { /* already finished */ }
  }
  resetAlbumForm();
  albumEl('album-modal').classList.remove('open');
}

// The items of the album as the backend has them now. A text the editor has typed but not saved yet stays in its box.
function adoptAlbum(album) {
  const at = (appState.albums || []).findIndex((x) => Number(x.id) === Number(album.id));
  if (at >= 0) appState.albums[at] = album;
  if (Number(album.id) !== Number(albumForm.id)) return;       // (the form shows another album by now: a late answer must not change it)
  const typed = new Map(albumForm.photos.map((p) => [p.id, { caption: p.caption, caption_en: p.caption_en }]));
  albumForm.photos = (album.photos || []).map((p) => ({
    ...p,
    _orig: { caption: p.caption || '', caption_en: p.caption_en || '' },
    ...(typed.get(p.id) || {})
  }));
  albumForm.coverId = album.cover_id || null;
  renderAlbumPhotos();
}

// ---- the items of the form ---------------------------------------------------------------------------------------------------
// where a video comes from, in a few words: "YouTube • abc123" or the name of the file / of the linked file
function videoSourceLabel(url) {
  const found = YOUTUBE_RE.exec(String(url || ''));
  if (found) return `YouTube • ${found[1]}`;
  try { return decodeURIComponent(new URL(url, window.location.href).pathname.split('/').pop()) || String(url); } catch (e) { return String(url || ''); }
}

function photoRowHTML(p, kind, index, total) {
  const video = albumForm.kind === 'video';
  const src = kind === 'new' ? p.url : (p.image ? formatAssetUrl(p.image) : '');
  const key = kind === 'new' ? `data-key="${p.key}"` : `data-id="${p.id}"`;
  const isCover = kind === 'saved' && Number(albumForm.coverId || (albumForm.photos[0] && albumForm.photos[0].id)) === Number(p.id);
  const picture = src
    ? `<img class="album-photo-thumb" src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async" data-no-i18n>`
    : '<span class="album-photo-thumb album-photo-thumb-empty"><i class="fa-solid fa-film"></i></span>';
  const source = !video ? '' : `<div class="album-photo-source" data-no-i18n>${escapeHtml(kind === 'new'
    ? (p.file ? `${p.name} • ${videoSize(p.file.size)}` : videoSourceLabel(p.link)) : videoSourceLabel(p.video_url))}</div>`;
  const buttons = kind === 'new'
    ? `<button type="button" class="action-btn delete-btn" data-act="remove" title="काढा"><i class="fa-solid fa-xmark"></i></button>`
    : `<button type="button" class="action-btn" data-act="up" title="वर हलवा"${index === 0 ? ' disabled' : ''}><i class="fa-solid fa-arrow-up"></i></button>
       <button type="button" class="action-btn" data-act="down" title="खाली हलवा"${index === total - 1 ? ' disabled' : ''}><i class="fa-solid fa-arrow-down"></i></button>
       <button type="button" class="action-btn${isCover ? ' is-cover' : ''}" data-act="cover" title="${isCover ? 'हा अल्बमचा कव्हर आहे' : 'कव्हर करा'}"><i class="fa-${isCover ? 'solid' : 'regular'} fa-star"></i></button>
       <button type="button" class="action-btn delete-btn" data-act="delete" title="${video ? 'व्हिडिओ हटवा' : 'फोटो हटवा'}"><i class="fa-regular fa-trash-can"></i></button>`;
  return `
    <div class="album-photo-row${kind === 'new' ? ' is-new' : ''}" ${key}>
      <div class="album-photo-thumbbox">${picture}${video ? '<span class="album-photo-play"><i class="fa-solid fa-play"></i></span>' : ''}${kind === 'new' ? '<span class="album-photo-new">नवीन</span>' : ''}</div>
      <div class="album-photo-fields">
        <div data-lang-field="mr"><textarea class="form-control album-photo-caption" rows="3" maxlength="600" data-field="caption" placeholder="${video ? 'व्हिडिओखालील २-३ ओळींचे वर्णन (पर्यायी)' : 'फोटोखालील २-३ ओळींचे वर्णन (पर्यायी)'}">${escapeHtml(p.caption || '')}</textarea></div>
        <div data-lang-field="en" hidden><textarea class="form-control album-photo-caption" rows="3" maxlength="600" data-field="caption_en" placeholder="${video ? '2-3 lines under the video (optional)' : '2-3 lines under the photo (optional)'}" data-no-i18n>${escapeHtml(p.caption_en || '')}</textarea></div>
        ${source}
      </div>
      <div class="album-photo-actions">${buttons}</div>
    </div>`;
}

function renderAlbumPhotos() {
  const box = albumEl('album-photos');
  const saved = albumForm.photos;
  const total = saved.length;
  box.innerHTML = saved.map((p, i) => photoRowHTML(p, 'saved', i, total)).join('') + albumForm.pending.map((p) => photoRowHTML(p, 'new', 0, 0)).join('');
  albumEl('album-photos-count').textContent = `${saved.length + albumForm.pending.length} / ${GALLERY_MAX_PHOTOS}`;
  box.hidden = !(saved.length || albumForm.pending.length);
  const modal = albumEl('album-modal');
  setFormLang('album-modal', modal.dataset.lang || sidebarLang());       // (the new rows show the language that is chosen)
}

// a typed caption is kept in the form's state (the box is drawn again after a move)
albumEl('album-photos').addEventListener('input', (e) => {
  const box = e.target.closest('textarea[data-field]');
  const row = e.target.closest('.album-photo-row');
  if (!box || !row) return;
  const photo = row.dataset.key
    ? albumForm.pending.find((p) => p.key === row.dataset.key)
    : albumForm.photos.find((p) => Number(p.id) === Number(row.dataset.id));
  if (photo) photo[box.dataset.field] = box.value;
});

albumEl('album-photos').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  const row = e.target.closest('.album-photo-row');
  if (!btn || !row || btn.disabled || albumForm.saving) return;
  const act = btn.dataset.act;
  if (act === 'remove') {
    const at = albumForm.pending.findIndex((p) => p.key === row.dataset.key);
    if (at >= 0) {
      const gone = albumForm.pending.splice(at, 1)[0];
      if (gone.url && gone.url.startsWith('blob:')) URL.revokeObjectURL(gone.url);
      renderAlbumPhotos();
    }
    return;
  }
  const id = Number(row.dataset.id);
  const index = albumForm.photos.findIndex((p) => Number(p.id) === id);
  if (index < 0 || albumForm.id === null) return;
  btn.disabled = true;
  try {
    if (act === 'up' || act === 'down') {
      await albumCall(`/api/albums/${albumForm.id}/photos/${id}`, 'PUT', { sort_order: index + 1 + (act === 'up' ? -1 : 1) });
    } else if (act === 'cover') {
      await albumCall(`/api/albums/${albumForm.id}`, 'PUT', { cover_id: id });
    } else if (act === 'delete') {
      const video = albumForm.kind === 'video';
      if (!confirm(video
        ? msg('हा व्हिडिओ हटवायचा आहे का?\n\nतो अल्बममधून व वेबसाईटवरूनही निघून जाईल आणि अपलोड केलेली फाईल (असल्यास) कायमची डिलीट होईल.',
              'Delete this video?\n\nIt will disappear from the album and the website, and the uploaded file (if there is one) will be deleted for good.')
        : msg('हा फोटो हटवायचा आहे का?\n\nतो अल्बममधून व वेबसाईटवरूनही निघून जाईल आणि अपलोड केलेली फाईल कायमची डिलीट होईल.',
              'Delete this photo?\n\nIt will disappear from the album and the website, and the uploaded file will be deleted for good.'))) return;
      await albumCall(`/api/albums/${albumForm.id}/photos/${id}`, 'DELETE');
      showToast(video ? 'व्हिडिओ हटवला!' : 'फोटो हटवला!', 'success');
    }
  } catch (err) {
    showToast(err.message || 'सर्व्हर त्रुटी: बदल करता आला नाही.', 'error');
  } finally {
    btn.disabled = false;
  }
});

// one request about the open album: what the backend says is handed back
async function albumRequest(path, method, body) {
  const res = await apiFetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!data.success) throw new Error(data.error || 'त्रुटी आली.');
  return data;
}

// the same, and the answer's album replaces what the form shows
async function albumCall(path, method, body) {
  const data = await albumRequest(path, method, body);
  if (data.album) adoptAlbum(data.album);
  return data;
}

// ---- choosing photos ----------------------------------------------------------------------------------------------------------
const albumFull = () => albumForm.photos.length + albumForm.pending.length >= GALLERY_MAX_PHOTOS;

async function handleAlbumFilesChosen(input) {
  const files = [...(input.files || [])];
  input.value = '';                      // the same files can be chosen again
  await addAlbumFiles(files);
}

async function addAlbumFiles(files) {
  if (albumForm.saving || albumForm.kind !== 'photo') return;
  if (albumForm.preparing) { showToast('फोटो तयार होत आहेत — थोडे थांबा.', 'error'); return; }
  const run = albumForm.run;
  const wanted = files.length;
  albumForm.preparing = true;
  let skipped = 0;
  let limited = false;
  try {
    for (const [at, file] of files.entries()) {
      if (albumFull()) { limited = true; break; }
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!GALLERY_EXTENSIONS.includes(ext) && !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { skipped++; continue; }
      if (wanted > 5) setAlbumProgress(`फोटो तयार होत आहेत... ${at + 1} / ${wanted}`, at, wanted, `${at + 1} / ${wanted}`);     // (a big pile takes a while: say how far it is)
      const prepared = await prepareAdImage(file, GALLERY_EXTENSIONS.includes(ext) ? ext : 'jpg');
      if (run !== albumForm.run) return;                         // the form was closed meanwhile: nothing of it goes into another form
      if (!prepared) { skipped++; continue; }
      albumForm.pending.push({
        key: 'n' + (++albumForm.counter), kind: 'photo', blob: prepared.blob, ext: prepared.ext, url: URL.createObjectURL(prepared.blob),
        name: file.name, caption: '', caption_en: ''
      });
      if (albumForm.pending.length % GALLERY_DRAW_EVERY === 0 && !albumEl('album-photos').contains(document.activeElement)) renderAlbumPhotos();     // (the list grows while the rest is made ready)
    }
  } finally {
    if (run === albumForm.run) {
      albumForm.preparing = false;
      if (!albumForm.saving) albumEl('album-progress').hidden = true;
    }
  }
  if (run !== albumForm.run) return;
  renderAlbumPhotos();
  // (said after the list is drawn: drawing it in the English Admin would drop the English words of a message that was put up before it)
  if (limited) showToast(`एका अल्बममध्ये जास्तीत जास्त ${GALLERY_MAX_PHOTOS} फोटो. बाकीचे घेतले नाहीत.`, 'error');
  if (skipped) showToast(`${skipped} फाईल फोटो म्हणून उघडता आली नाही (PNG, JPG, WebP किंवा GIF हवी).`, 'error');
}

// ---- choosing videos: a link, or a file of the computer ----------------------------------------------------------------------------
function addAlbumVideoLink() {
  if (albumForm.saving || albumForm.kind !== 'video') return;
  const input = albumEl('album-video-link');
  const text = input.value.trim();
  if (!text) return;
  const link = readVideoLink(text);
  if (!link) {
    showToast('ही लिंक ओळखली नाही — YouTube लिंक किंवा .mp4 / .webm ची थेट लिंक द्या.', 'error');
    return;
  }
  if (albumFull()) { showToast(`एका अल्बममध्ये जास्तीत जास्त ${GALLERY_MAX_PHOTOS} व्हिडिओ. बाकीचे घेतले नाहीत.`, 'error'); return; }
  albumForm.pending.push({ key: 'n' + (++albumForm.counter), kind: 'video', link: link.url, file: null, poster: null, url: link.thumb || '', name: link.url, caption: '', caption_en: '' });
  input.value = '';
  renderAlbumPhotos();
}

async function handleAlbumVideoFilesChosen(input) {
  const files = [...(input.files || [])];
  input.value = '';
  await addAlbumVideoFiles(files);
}

async function addAlbumVideoFiles(files) {
  if (albumForm.saving || albumForm.kind !== 'video') return;
  let skipped = 0;
  const notes = [];                                      // (said after the list is drawn: see addAlbumFiles)
  for (const file of files) {
    if (albumFull()) { notes.push(`एका अल्बममध्ये जास्तीत जास्त ${GALLERY_MAX_PHOTOS} व्हिडिओ. बाकीचे घेतले नाहीत.`); break; }
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!VIDEO_EXTENSIONS.includes(ext)) { skipped++; continue; }
    if (file.size > appState.maxVideoMb * 1048576) {
      notes.push(`${file.name}: फाईल खूप मोठी आहे (${videoSize(file.size)}). कमाल मर्यादा ${appState.maxVideoMb} MB आहे.`);
      continue;
    }
    const local = URL.createObjectURL(file);
    const info = await probeVideo(local);                // (its length and one picture, which becomes the video's picture)
    URL.revokeObjectURL(local);
    if (info && info.ok === false) notes.push(`${file.name}: हा व्हिडिओ या ब्राउझरमध्ये चालत नाही — तो अपलोड होईल, पण तपासून पाहा.`);
    const poster = info && info.poster ? info.poster : null;
    albumForm.pending.push({
      key: 'n' + (++albumForm.counter), kind: 'video', link: '', file, poster, url: poster ? URL.createObjectURL(poster) : '', name: file.name, caption: '', caption_en: ''
    });
  }
  if (skipped) notes.push(`${skipped} फाईल व्हिडिओ नाही (MP4, WebM, MOV, M4V किंवा OGV हवी).`);
  renderAlbumPhotos();
  notes.forEach((text) => showToast(text, 'error'));
}

(function initAlbumDrop() {
  const wire = (areaId, inputId, add) => {
    const area = albumEl(areaId);
    if (!area) return;
    ['dragenter', 'dragover'].forEach((ev) => area.addEventListener(ev, (e) => { e.preventDefault(); area.classList.add('is-dragover'); }));
    ['dragleave', 'drop'].forEach((ev) => area.addEventListener(ev, (e) => { e.preventDefault(); area.classList.remove('is-dragover'); }));
    area.addEventListener('drop', (e) => { add([...(e.dataTransfer && e.dataTransfer.files || [])]); });
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); albumEl(inputId).click(); }
    });
  };
  wire('album-drop', 'album-files', addAlbumFiles);
  wire('album-video-drop', 'album-video-files', addAlbumVideoFiles);
  albumEl('album-video-link').addEventListener('keydown', (e) => {         // (Enter adds the link; it does not save the form)
    if (e.key === 'Enter') { e.preventDefault(); addAlbumVideoLink(); }
  });
})();

// ---- saving ---------------------------------------------------------------------------------------------------------------------
function setAlbumProgress(label, loaded, total, text) {
  albumEl('album-progress').hidden = false;
  albumEl('album-progress-label').textContent = label;
  const whole = albumForm.overall;                       // many photos in one save: the bar shows how far the whole save is, not the one photo
  const part = total ? Math.min(1, loaded / total) : 0;
  const pct = Math.min(100, Math.round((whole ? (whole.done + part) / whole.total : part) * 100));
  albumEl('album-progress-bar').style.width = pct + '%';
  albumEl('album-progress-pct').textContent = text !== undefined ? text : whole ? `${pct}%` : total ? `${pct}% • ${videoSize(loaded)} / ${videoSize(total)}` : '';
}

// POST a file (a photo, a video, a video's picture) with a progress bar (fetch cannot report how much of an upload is sent)
function uploadAlbumFile(path, blob, filename, label) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    albumForm.xhr = xhr;
    xhr.open('POST', API_BASE + path);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      if (e.loaded >= e.total && !albumForm.overall) setAlbumProgress('सर्व्हरवर जतन होत आहे...', e.total, e.total);
      else setAlbumProgress(label, e.loaded, e.total);
    };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch (e) { /* not JSON */ }
      if (xhr.status === 401) signedOut(msg('तुमचे लॉगिन संपले आहे. पुन्हा लॉगिन करा.', 'Your login has ended. Please sign in again.'));
      if (xhr.status >= 200 && xhr.status < 300 && data && data.success) {
        resolve(data);
      } else {
        const failure = new Error((data && data.error) || `HTTP ${xhr.status}`);
        failure.status = xhr.status;                         // (a busy server - 429 / 5xx - is tried again, a refusal is not)
        reject(failure);
      }
    };
    xhr.onerror = () => reject(new Error('network'));
    xhr.onabort = () => reject(new Error('aborted'));
    const form = new FormData();
    form.append('file', blob, filename);
    setAlbumProgress(label, 0, blob.size);
    xhr.send(form);
  });
}

// files that were uploaded but never got into the album (the save failed afterwards) are not left behind
async function discardAlbumUploads(uploads) {
  for (const { url, video } of uploads) {
    try {
      await apiFetch(video ? '/api/upload/video' : '/api/upload/gallery', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    } catch (e) { /* the file stays in assets/: harmless */ }
  }
}

// one new VIDEO: its files go up first (a video file, its picture), then it is added to the album
async function saveAlbumItem(albumId, item, n, total, run) {
  const uploads = [];
  try {
    const label = `व्हिडिओ ${n} / ${total} अपलोड होत आहे...`;
    let address = item.link;
    let picture = '';
    if (item.file) {
      const sent = await uploadAlbumFile('/api/upload/video', item.file, item.file.name, label);
      uploads.push({ url: sent.url, video: true });
      address = sent.url;
    }
    if (run !== albumForm.run) throw new Error('aborted');           // (the form was closed between two uploads)
    if (item.poster) {
      const sent = await uploadAlbumFile('/api/upload/image', item.poster, 'gallery-photo.jpg', label);
      uploads.push({ url: sent.url, video: false });
      picture = sent.url;
    }
    if (run !== albumForm.run) throw new Error('aborted');
    await albumCall(`/api/albums/${albumId}/photos`, 'POST', { video_url: address, image: picture, caption: item.caption || '', caption_en: item.caption_en || '' });
  } catch (err) {
    await discardAlbumUploads(uploads);                  // (uploaded, but not added to the album)
    throw err;
  }
}

// one photo goes up; it is sent again (GALLERY_RETRIES times) when the network broke or the server was busy, a refusal (too big, signed out ...) is final
async function uploadPhotoWithRetries(item, n, total, run) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await uploadAlbumFile('/api/upload/image', item.blob, `gallery-photo.${item.ext}`, `फोटो ${n} / ${total} अपलोड होत आहे...`);
    } catch (err) {
      const busy = err.message === 'network' || err.status >= 500 || err.status === 429;
      if (!busy || attempt >= GALLERY_RETRIES || run !== albumForm.run) throw err;
      setAlbumProgress(`फोटो ${n} / ${total} पुन्हा पाठवत आहे...`, 0, 1, '');
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      if (run !== albumForm.run) throw new Error('aborted');
    }
  }
}

// New photos (up to GALLERY_BATCH): each goes up on its own, then the ones that went up are put into the album with ONE request. A photo that cannot
// be sent stops the save, after the photos before it were put in. Returns how many are in the album now.
async function saveAlbumPhotos(albumId, batch, done, total, run) {
  const rows = [];                                       // what goes into the album: { image, caption, caption_en }
  const uploads = [];                                    // the files that went up for them (taken back when the request fails)
  let stopped = null;
  for (let i = 0; i < batch.length && run === albumForm.run; i++) {
    const item = batch[i];
    if (albumForm.overall) albumForm.overall.done = done + i;
    try {
      const sent = await uploadPhotoWithRetries(item, done + i + 1, total, run);
      uploads.push({ url: sent.url, video: false });
      rows.push({ image: sent.url, caption: item.caption || '', caption_en: item.caption_en || '' });
    } catch (err) {
      stopped = err;
      break;
    }
  }
  if (rows.length) {
    let data;
    try {
      data = await albumRequest(`/api/albums/${albumId}/photos`, 'POST', { photos: rows });
    } catch (err) {
      await discardAlbumUploads(uploads);                // (uploaded, but not added to the album)
      throw err;
    }
    if (run === albumForm.run) {                         // they are in the album now: out of the form's list of new photos
      albumForm.pending.splice(0, rows.length).forEach((p) => { if (p.url && p.url.startsWith('blob:')) URL.revokeObjectURL(p.url); });
    }
    if (data.album) adoptAlbum(data.album);              // (the list is drawn once: the saved photos and the new ones that wait)
  }
  if (stopped) throw stopped;
  return rows.length;
}

async function handleAlbumFormSubmit(e) {
  e.preventDefault();
  if (albumForm.saving) return;
  if (albumForm.preparing) { showToast('फोटो तयार होत आहेत — थोडे थांबा.', 'error'); return; }
  const run = albumForm.run;
  const value = (id) => albumEl(id).value.trim();
  const payload = {
    title: value('form-album-title'), title_en: value('form-album-title-en'),
    caption: value('form-album-caption'), caption_en: value('form-album-caption-en'),
    event_date: albumEl('form-album-date').value
  };
  if (!payload.title) {
    setFormLang('album-modal', 'mr');
    albumEl('form-album-title').focus();
    showToast('अल्बमचे नाव लिहा.', 'error');
    return;
  }
  const saveBtn = albumEl('btn-save-album');
  albumForm.saving = true;
  albumForm.cancelled = false;
  saveBtn.disabled = true;
  saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> जतन होत आहे...';
  let failed = 0;
  try {
    // 1. the album itself
    if (albumForm.id === null) {
      const res = await apiFetch('/api/albums', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, kind: albumForm.kind }) });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'त्रुटी आली.');
      albumForm.id = data.album.id;                      // (a failure below leaves an album that is saved: the form goes on with it, nothing is made twice)
      appState.albums = [data.album, ...(appState.albums || [])];
      setAlbumFormMode(albumForm.id);
    } else {
      await albumCall(`/api/albums/${albumForm.id}`, 'PUT', payload);
    }
    // 2. the texts of the saved items that were changed
    for (const p of albumForm.photos.slice()) {
      if (albumForm.cancelled || run !== albumForm.run) return;
      if ((p.caption || '') === p._orig.caption && (p.caption_en || '') === p._orig.caption_en) continue;
      await albumCall(`/api/albums/${albumForm.id}/photos/${p.id}`, 'PUT', { caption: p.caption || '', caption_en: p.caption_en || '' });
    }
    // 3. the new items: a video one by one, photos 40 at a time (each photo goes up on its own, the 40 are put into the album with one request)
    const albumId = albumForm.id;
    const total = albumForm.pending.length;
    const photos = albumForm.kind === 'photo';
    albumForm.overall = photos && total > 1 ? { done: 0, total } : null;
    let done = 0;
    let stopped = false;
    while (albumForm.pending.length && !albumForm.cancelled && run === albumForm.run) {
      try {
        if (photos) {
          done += await saveAlbumPhotos(albumId, albumForm.pending.slice(0, GALLERY_BATCH), done, total, run);
        } else {
          const item = albumForm.pending[0];
          await saveAlbumItem(albumId, item, done + 1, total, run);
          done++;
          if (run === albumForm.run) {
            if (item.url && item.url.startsWith('blob:')) URL.revokeObjectURL(item.url);
            albumForm.pending.shift();
            renderAlbumPhotos();
          }
        }
      } catch (err) {
        if (albumForm.cancelled || run !== albumForm.run || err.message === 'aborted') { stopped = true; break; }
        failed++;
        const stuck = albumForm.pending[0];              // (the first one that is not in the album: the ones before it are saved)
        showToast(`${stuck ? stuck.name + ': ' : ''}${err.message}`, 'error');
        break;                                           // (the items that are not sent yet stay in the form: save again)
      }
    }
    if (stopped || albumForm.cancelled || run !== albumForm.run) {         // (the form was closed: what is saved stays, nothing more is said)
      await fetchGallery();
      return;
    }
    if (failed) {
      showToast('काही फाईल्स अपलोड झाल्या नाहीत — त्या फॉर्ममध्येच आहेत. पुन्हा "अल्बम जतन करा" दाबा.', 'error');
    } else {
      showToast('अल्बम जतन झाला!', 'success');
      resetAlbumForm();
      albumEl('album-modal').classList.remove('open');
    }
    await fetchGallery();
  } catch (err) {
    console.error('Error saving album:', err);
    showToast(err.message && err.message !== 'Failed to fetch' ? err.message : 'सर्व्हर त्रुटी: अल्बम जतन होऊ शकला नाही.', 'error');
  } finally {
    albumForm.saving = false;
    albumForm.overall = null;
    saveBtn.disabled = false;
    saveBtn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> अल्बम जतन करा';
    albumForm.xhr = null;
    if (!albumEl('album-modal').classList.contains('open')) albumEl('album-progress').hidden = true;
  }
}

// ---- deleting ---------------------------------------------------------------------------------------------------------------------
async function confirmDeleteAlbum(id) {
  const a = (appState.albums || []).find((x) => Number(x.id) === Number(id));
  if (!a) return;
  const video = albumIsVideo(a);
  if (!confirm(video
    ? msg(`हा अल्बम व त्यातले सर्व ${a.photos_count || 0} व्हिडिओ हटवायचे आहेत का?\n\n"${a.title}"\n\nते वेबसाईटवरूनही निघून जातील आणि अपलोड केलेल्या फाईल्स कायमच्या डिलीट होतील.`,
          `Delete this album and all its ${a.photos_count || 0} videos?\n\n"${a.title}"\n\nThey will also disappear from the website and the uploaded files will be deleted for good.`)
    : msg(`हा अल्बम व त्यातले सर्व ${a.photos_count || 0} फोटो हटवायचे आहेत का?\n\n"${a.title}"\n\nते वेबसाईटवरूनही निघून जातील आणि अपलोड केलेल्या फाईल्स कायमच्या डिलीट होतील.`,
          `Delete this album and all its ${a.photos_count || 0} photos?\n\n"${a.title}"\n\nThey will also disappear from the website and the uploaded files will be deleted for good.`))) return;
  try {
    const res = await apiFetch(`/api/albums/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('अल्बम हटवला!', 'success');
      await fetchGallery();
    } else {
      showToast(data.error || 'हटवणे अयशस्वी.', 'error');
    }
  } catch (err) {
    console.error(err);
    showToast('सर्व्हर त्रुटी: अल्बम हटवता आला नाही.', 'error');
  }
}
