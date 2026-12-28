// Photo editor: reads and writes the photo list and photos through the Worker.
const FILE = '/content/photos.json';
const MAX_SIZE = 2200;
const THUMB_WIDTH = 1000;

const $ = (selector) => document.querySelector(selector);
let photos = [];
let version = 0;
let dirty = false;
let busy = false;

const say = (text) => { $('#status').textContent = text; };

async function api(path, options) {
  const response = await fetch(path, { cache: 'no-store', ...options });
  if (!response.ok) {
    const error = new Error(await response.text() || response.statusText);
    error.status = response.status;
    throw error;
  }
  return response;
}

function setState() {
  $('#save').disabled = busy || !dirty;
  $('#add').disabled = busy;
  $('#list').inert = busy;
}

function changed() {
  dirty = true;
  say('Unsaved changes.');
  setState();
}

function button(label, text, disabled, action) {
  const element = Object.assign(document.createElement('button'), { type: 'button', textContent: text, disabled });
  element.setAttribute('aria-label', label);
  element.addEventListener('click', action);
  return element;
}

function move(from, to) {
  photos.splice(to, 0, ...photos.splice(from, 1));
  render();
  changed();
}

function render() {
  $('#list').replaceChildren(...photos.map((photo, i) => {
    const image = Object.assign(document.createElement('img'), { src: photo.url || photo.image, alt: '', loading: 'lazy' });
    const input = Object.assign(document.createElement('input'), { value: photo.alt || '', placeholder: 'Describe the photo' });
    input.setAttribute('aria-label', 'Description');
    input.addEventListener('input', () => { photo.alt = input.value; changed(); });
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      button('Move to top', '⤒', i === 0, () => move(i, 0)),
      button('Move up', '↑', i === 0, () => move(i, i - 1)),
      button('Move down', '↓', i === photos.length - 1, () => move(i, i + 1)),
      button('Remove', '×', false, () => { photos.splice(i, 1); render(); changed(); }),
    );
    const item = document.createElement('li');
    item.append(image, input, actions);
    return item;
  }));
  setState();
}

async function load() {
  say('Loading…');
  const response = await fetch(FILE, { cache: 'no-store' });
  if (!response.ok && response.status !== 404) throw new Error(response.statusText);
  const data = response.ok ? await response.json() : {};
  photos = data.photos || [];
  version = data.version || 0;
  dirty = false;
  render();
  say('');
}

// Shrink to a JPEG. This also drops camera metadata such as location.
function jpeg(bitmap, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject()), 'image/jpeg', 0.85));
}

async function resize(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  return {
    blob: await jpeg(bitmap, Math.min(1, MAX_SIZE / Math.max(bitmap.width, bitmap.height))),
    thumb: await jpeg(bitmap, Math.min(1, THUMB_WIDTH / bitmap.width)),
  };
}

async function add(files) {
  busy = true;
  setState();
  const added = [];
  const failed = [];
  for (const file of files) {
    say(`Preparing ${file.name}…`);
    try {
      const { blob, thumb } = await resize(file);
      const stem = file.name.replace(/\.[^.]*$/, '').replace(/[^a-z0-9_-]+/gi, '-') || 'photo';
      const name = `${stem}-${Date.now().toString(36)}${added.length}.jpg`;
      added.push({ image: `/images/web/${name}`, alt: '', blob, thumb, url: URL.createObjectURL(blob) });
    } catch {
      failed.push(file.name);
    }
  }
  photos.splice(1, 0, ...added); // after the first photo, which opens the site
  busy = false;
  render();
  if (added.length) changed();
  if (failed.length) say(`Could not read ${failed.join(', ')}. Try a JPEG, or use Safari for HEIC.`);
}

// Photos go up first, so the list never points at a missing one.
async function save() {
  busy = true;
  setState();
  say('Saving…');
  try {
    for (const photo of photos.filter((p) => p.blob)) {
      await api(photo.image, { method: 'PUT', body: photo.blob });
      await api(photo.image.replace('/web/', '/thumb/').replace(/\.jpg$/, '.webp'), { method: 'PUT', body: photo.thumb });
      delete photo.blob;
      delete photo.thumb;
    }
    const list = photos.map(({ image, alt }) => ({ image, alt }));
    const response = await api(FILE, { method: 'PUT', body: JSON.stringify({ version, photos: list }) });
    version = (await response.json()).version;
    dirty = false;
    say('Saved. The site updates within a minute.');
  } catch (error) {
    // Unsaved changes stay on screen, so signing in again loses nothing.
    if (error.status === 401) showSignIn(true);
    say(`Not saved: ${error.message}`);
  }
  busy = false;
  setState();
}

function showSignIn(show) {
  $('#sign-in').hidden = !show;
  $('#sign-out').hidden = show;
  if (show) $('#editor').hidden = true;
}

async function start() {
  try {
    await api('/api/session');
    showSignIn(false);
    // After an expired session, keep the changes that were not saved.
    if (!dirty) await load();
    else say('Unsaved changes.');
    $('#editor').hidden = false;
  } catch (error) {
    if (error.status === 401) showSignIn(true);
    else say(`Could not load: ${error.message}`);
  }
}

$('#sign-in').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/login', { method: 'POST', body: $('#password').value });
    $('#password').value = '';
    say('');
    await start();
  } catch (error) {
    say(error.message);
  }
});
$('#sign-out').addEventListener('click', async () => {
  if (dirty && !confirm('Discard unsaved changes and sign out?')) return;
  try {
    await api('/api/logout', { method: 'POST' });
    dirty = false;
    say('');
    showSignIn(true);
  } catch (error) {
    say(`Could not sign out: ${error.message}`);
  }
});
$('#add').addEventListener('change', (event) => {
  add([...event.target.files]).then(() => { event.target.value = ''; });
});
$('#save').addEventListener('click', save);
addEventListener('beforeunload', (event) => { if (dirty) event.preventDefault(); });
// Drop the token the old GitHub editor left on this device.
localStorage.removeItem('github-token');

start();
